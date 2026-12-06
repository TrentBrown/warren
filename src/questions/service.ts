/**
 * The questions inbox (docs/design/questions-inbox.md): the one
 * implementation the HTTP handlers wrap.
 *
 * A controller posts a question; a human answers or withdraws it in the
 * console; the controller appends outcomes. Warren stores the poster's
 * options and labels as opaque data and interprets none of them. Run states
 * are untouched.
 *
 * Order of checks for a state change: parse (400) → load (404) → open
 * (409) → content (422) → one guarded UPDATE. Every refusal therefore stores
 * nothing, and a concurrent loser of the guarded UPDATE gets 409.
 */

import { NotFoundError, StateTransitionError } from "../core/errors.ts";
import { generateId } from "../core/ids.ts";
import type { QuestionLink, QuestionOutcome, QuestionView } from "../core/wire.ts";
import type { QuestionsRepo } from "../db/repos/questions.ts";
import type { QuestionOutcomeRow, QuestionRow } from "../db/schema.ts";
import { QuestionInputRejectedError, QuestionOutcomeConflictError } from "./errors.ts";
import {
	type AnswerInput,
	parseAnswer,
	parseCreateQuestion,
	parseOutcome,
	parseWithdraw,
	QUESTION_LIMITS,
	type QuestionListFilter,
} from "./parse.ts";
import { assertNoSecrets } from "./secrets.ts";

/** The first and only answer revision (scratchpad W8). */
export const QUESTION_ANSWER_REVISION = 1;

export interface QuestionsDeps {
	readonly questions: QuestionsRepo;
	readonly now?: () => Date;
}

/** A write result: the question, and whether this call created the row. */
export interface QuestionWrite {
	readonly question: QuestionView;
	readonly created: boolean;
}

function nowIso(deps: QuestionsDeps): string {
	return (deps.now?.() ?? new Date()).toISOString();
}

function toOutcome(row: QuestionOutcomeRow): QuestionOutcome {
	return { key: row.key, body: row.body, links: row.links, createdAt: row.createdAt };
}

/** Project a stored row and its outcomes onto the wire shape. */
export function toQuestionView(row: QuestionRow, outcomes: QuestionOutcomeRow[]): QuestionView {
	return {
		id: row.id,
		projectId: row.projectId,
		runId: row.runId,
		externalKey: row.externalKey,
		title: row.title,
		body: row.body,
		options: row.options,
		recommendedOptionId: row.recommendedOptionId,
		labels: row.labels,
		links: row.links,
		state: row.state,
		answer: row.answer,
		withdrawal: row.withdrawal,
		outcomes: outcomes.map(toOutcome),
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

async function view(deps: QuestionsDeps, row: QuestionRow): Promise<QuestionView> {
	return toQuestionView(row, await deps.questions.listOutcomes([row.id]));
}

async function load(deps: QuestionsDeps, id: string): Promise<QuestionRow> {
	const row = await deps.questions.get(id);
	if (row === undefined) throw new NotFoundError(`question not found: ${id}`);
	return row;
}

function assertOpen(row: QuestionRow): void {
	if (row.state !== "open") {
		throw new StateTransitionError(
			`question ${row.id} is ${row.state}; only an open question changes`,
		);
	}
}

/** After a guarded UPDATE matched nothing: the question was deleted or a racer won. */
async function lostRace(deps: QuestionsDeps, id: string): Promise<never> {
	assertOpen(await load(deps, id));
	throw new StateTransitionError(`question ${id} changed state concurrently`);
}

/** `POST /questions`. Idempotent on `externalKey` (scratchpad W9). */
export async function createQuestion(deps: QuestionsDeps, body: unknown): Promise<QuestionWrite> {
	const input = parseCreateQuestion(body);
	const existing = await deps.questions.getByExternalKey(input.externalKey);
	if (existing !== undefined) return { question: await view(deps, existing), created: false };
	const at = nowIso(deps);
	const inserted = await deps.questions.insertIfAbsent({
		id: generateId("question"),
		...input,
		state: "open",
		answer: null,
		withdrawal: null,
		createdAt: at,
		updatedAt: at,
	});
	if (inserted !== null) return { question: toQuestionView(inserted, []), created: true };
	// A concurrent first post won the unique index: return its row.
	const winner = await deps.questions.getByExternalKey(input.externalKey);
	if (winner === undefined) throw new StateTransitionError("question create raced a delete");
	return { question: await view(deps, winner), created: false };
}

export async function listQuestions(
	deps: QuestionsDeps,
	filter: QuestionListFilter,
): Promise<QuestionView[]> {
	const rows = await deps.questions.list({ ...filter, limit: QUESTION_LIMITS.listRows });
	const outcomes = await deps.questions.listOutcomes(rows.map((r) => r.id));
	return rows.map((row) =>
		toQuestionView(
			row,
			outcomes.filter((o) => o.questionId === row.id),
		),
	);
}

export async function getQuestion(deps: QuestionsDeps, id: string): Promise<QuestionView> {
	return await view(deps, await load(deps, id));
}

/** The AC5 422 rules for an answer against the stored question. */
function assertAnswerAcceptable(row: QuestionRow, input: AnswerInput): void {
	const option = row.options.find((o) => o.id === input.optionId);
	if (option === undefined) {
		throw new QuestionInputRejectedError(
			`optionId '${input.optionId}' is not an option of this question`,
		);
	}
	const declared = new Set(row.labels.map((l) => l.id));
	const unknown = input.labels.filter((l) => !declared.has(l));
	if (unknown.length > 0) {
		throw new QuestionInputRejectedError(
			`label(s) not declared on this question: ${unknown.join(", ")}`,
		);
	}
	if (option.noteRequired === true && (input.note === null || input.note.trim() === "")) {
		throw new QuestionInputRejectedError(`option '${option.id}' requires a note`);
	}
	assertNoSecrets({ note: input.note });
}

/** `POST /questions/:id/answer`. */
export async function answerQuestion(
	deps: QuestionsDeps,
	id: string,
	body: unknown,
): Promise<QuestionView> {
	const input = parseAnswer(body);
	const row = await load(deps, id);
	assertOpen(row);
	assertAnswerAcceptable(row, input);
	const at = nowIso(deps);
	const note = input.note !== null && input.note.trim() !== "" ? input.note : null;
	const updated = await deps.questions.transitionFromOpen(id, {
		state: "answered",
		at,
		answer: {
			optionId: input.optionId,
			note,
			labels: input.labels,
			revision: QUESTION_ANSWER_REVISION,
			answeredAt: at,
		},
	});
	return updated === null ? await lostRace(deps, id) : await view(deps, updated);
}

/** `POST /questions/:id/withdraw`. */
export async function withdrawQuestion(
	deps: QuestionsDeps,
	id: string,
	body: unknown,
): Promise<QuestionView> {
	const input = parseWithdraw(body);
	assertOpen(await load(deps, id));
	assertNoSecrets({ note: input.note });
	const at = nowIso(deps);
	const note = input.note !== null && input.note.trim() !== "" ? input.note : null;
	const updated = await deps.questions.transitionFromOpen(id, {
		state: "withdrawn",
		at,
		withdrawal: { by: input.by, note, at },
	});
	return updated === null ? await lostRace(deps, id) : await view(deps, updated);
}

/**
 * Whether a stored outcome equals a request. Links compare field by field:
 * Postgres `jsonb` does not keep object key order, so a serialized
 * comparison would call an identical replay a conflict.
 */
function sameOutcome(
	row: QuestionOutcomeRow,
	body: string,
	links: readonly QuestionLink[],
): boolean {
	return (
		row.body === body &&
		row.links.length === links.length &&
		row.links.every((l, i) => l.label === links[i]?.label && l.url === links[i]?.url)
	);
}

/** `POST /questions/:id/outcome`. Append-only, idempotent on (question, key). */
export async function appendQuestionOutcome(
	deps: QuestionsDeps,
	id: string,
	body: unknown,
): Promise<QuestionWrite> {
	const input = parseOutcome(body);
	await load(deps, id);
	assertNoSecrets({
		key: input.key,
		body: input.body,
		...Object.fromEntries(
			input.links.flatMap((l, i) => [
				[`links[${i}].label`, l.label],
				[`links[${i}].url`, l.url],
			]),
		),
	});
	const result = await deps.questions.appendOutcome(
		{ questionId: id, ...input, createdAt: nowIso(deps) },
		QUESTION_LIMITS.outcomesPerQuestion,
	);
	if (result.kind === "cap") {
		throw new QuestionOutcomeConflictError(
			`question ${id} already has ${QUESTION_LIMITS.outcomesPerQuestion} outcomes`,
		);
	}
	if (result.kind === "inserted") return { question: await getQuestion(deps, id), created: true };
	if (!sameOutcome(result.row, input.body, input.links)) {
		throw new QuestionOutcomeConflictError(
			`outcome '${input.key}' already exists with a different body or links`,
		);
	}
	return { question: await getQuestion(deps, id), created: false };
}
