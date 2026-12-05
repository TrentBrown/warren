/**
 * Strict request-body parsing for the questions inbox
 * (docs/design/questions-inbox.md). Every failure here is a malformed request:
 * a `ValidationError` (400) that stores nothing. Unknown keys, wrong types and
 * the size limits (scratchpad W10) are refused. The semantic refusals AC5 maps
 * to 422 (unknown option or label, missing note, secrets) live in
 * `./service.ts`, because they need the stored question.
 */

import { ValidationError } from "../core/errors.ts";
import {
	isQuestionState,
	isQuestionWithdrawnBy,
	type QuestionLabel,
	type QuestionLink,
	type QuestionOption,
	type QuestionState,
	type QuestionWithdrawnBy,
} from "../core/wire.ts";

export const QUESTION_LIMITS = {
	externalKey: 200,
	reference: 128,
	title: 200,
	body: 64 * 1024,
	options: 20,
	optionLabel: 200,
	optionDescription: 2000,
	labels: 20,
	links: 20,
	linkLabel: 200,
	linkUrl: 2000,
	note: 8 * 1024,
	outcomeKey: 128,
	outcomeBody: 64 * 1024,
	outcomesPerQuestion: 100,
	listRows: 500,
} as const;

/** Option and label ids: short, URL-safe, starting with a letter or digit. */
const CHOICE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
/** Single-line identifiers carry no control characters. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the class IS the control characters
const CONTROL = /[\u0000-\u001f\u007f]/;

export interface CreateQuestionInput {
	readonly projectId: string;
	readonly runId: string | null;
	readonly externalKey: string;
	readonly title: string;
	readonly body: string;
	readonly options: QuestionOption[];
	readonly recommendedOptionId: string | null;
	readonly labels: QuestionLabel[];
	readonly links: QuestionLink[];
}

export interface AnswerInput {
	readonly optionId: string;
	readonly note: string | null;
	readonly labels: string[];
}

export interface WithdrawInput {
	readonly by: QuestionWithdrawnBy;
	readonly note: string | null;
}

export interface OutcomeInput {
	readonly key: string;
	readonly body: string;
	readonly links: QuestionLink[];
}

export interface QuestionListFilter {
	readonly state?: QuestionState;
	readonly projectId?: string;
}

type Obj = Record<string, unknown>;

function asObject(value: unknown, label: string): Obj {
	if (value === null || typeof value !== "object" || Array.isArray(value)) {
		throw new ValidationError(`${label} must be a JSON object`);
	}
	return value as Obj;
}

function onlyKeys(obj: Obj, allowed: readonly string[], label: string): void {
	const unknown = Object.keys(obj).filter((k) => !allowed.includes(k));
	if (unknown.length > 0) {
		throw new ValidationError(`unknown ${label} field(s): ${unknown.join(", ")}`);
	}
}

interface TextRule {
	readonly min?: number;
	/** Character limit (UTF-16 code units). */
	readonly max?: number;
	/** Byte limit on the UTF-8 encoding, for the KiB-sized fields (W10). */
	readonly maxBytes?: number;
	readonly singleLine?: boolean;
}

const UTF8 = new TextEncoder();

function text(value: unknown, label: string, rule: TextRule): string {
	if (typeof value !== "string") throw new ValidationError(`${label} must be a string`);
	if (value.length < (rule.min ?? 0)) throw new ValidationError(`${label} must not be empty`);
	if (rule.max !== undefined && value.length > rule.max) {
		throw new ValidationError(`${label} must be at most ${rule.max} characters`);
	}
	if (rule.maxBytes !== undefined && UTF8.encode(value).byteLength > rule.maxBytes) {
		throw new ValidationError(`${label} must be at most ${rule.maxBytes} bytes of UTF-8`);
	}
	// Postgres text cannot hold U+0000, so no field may carry it (both dialects agree).
	if (value.includes("\u0000")) throw new ValidationError(`${label} must not contain NUL`);
	if (rule.singleLine === true && CONTROL.test(value)) {
		throw new ValidationError(`${label} must not contain control characters`);
	}
	return value;
}

function optionalText(value: unknown, label: string, rule: TextRule): string | null {
	return value === undefined || value === null ? null : text(value, label, rule);
}

function choiceId(value: unknown, label: string): string {
	const id = text(value, label, { min: 1, max: 64, singleLine: true });
	if (!CHOICE_ID.test(id)) {
		throw new ValidationError(`${label} must match ${CHOICE_ID.source}`);
	}
	return id;
}

function list(value: unknown, label: string, max: number): unknown[] {
	if (!Array.isArray(value)) throw new ValidationError(`${label} must be an array`);
	if (value.length > max) throw new ValidationError(`${label} must have at most ${max} entries`);
	return value;
}

function assertUnique(ids: readonly string[], label: string): void {
	if (new Set(ids).size !== ids.length) throw new ValidationError(`${label} ids must be unique`);
}

function parseOption(value: unknown, i: number): QuestionOption {
	const obj = asObject(value, `options[${i}]`);
	onlyKeys(obj, ["id", "label", "description", "noteRequired"], `options[${i}]`);
	const description = optionalText(obj.description, `options[${i}].description`, {
		max: QUESTION_LIMITS.optionDescription,
	});
	if (obj.noteRequired !== undefined && typeof obj.noteRequired !== "boolean") {
		throw new ValidationError(`options[${i}].noteRequired must be a boolean`);
	}
	return {
		id: choiceId(obj.id, `options[${i}].id`),
		label: text(obj.label, `options[${i}].label`, { min: 1, max: QUESTION_LIMITS.optionLabel }),
		...(description !== null ? { description } : {}),
		...(typeof obj.noteRequired === "boolean" ? { noteRequired: obj.noteRequired } : {}),
	};
}

function parseLabel(value: unknown, i: number): QuestionLabel {
	const obj = asObject(value, `labels[${i}]`);
	onlyKeys(obj, ["id", "label"], `labels[${i}]`);
	return {
		id: choiceId(obj.id, `labels[${i}].id`),
		label: text(obj.label, `labels[${i}].label`, { min: 1, max: QUESTION_LIMITS.optionLabel }),
	};
}

/** Parse a `{label, url}` link; only absolute `http:` / `https:` URLs pass. */
export function parseLink(value: unknown, label: string): QuestionLink {
	const obj = asObject(value, label);
	onlyKeys(obj, ["label", "url"], label);
	const url = text(obj.url, `${label}.url`, {
		min: 1,
		max: QUESTION_LIMITS.linkUrl,
		singleLine: true,
	});
	let protocol: string;
	try {
		protocol = new URL(url).protocol;
	} catch {
		throw new ValidationError(`${label}.url must be an absolute URL`);
	}
	if (protocol !== "http:" && protocol !== "https:") {
		throw new ValidationError(`${label}.url must use http or https`);
	}
	return {
		label: text(obj.label, `${label}.label`, { min: 1, max: QUESTION_LIMITS.linkLabel }),
		url,
	};
}

function parseLinks(value: unknown, label: string): QuestionLink[] {
	return list(value, label, QUESTION_LIMITS.links).map((l, i) => parseLink(l, `${label}[${i}]`));
}

function reference(value: unknown, label: string): string {
	return text(value, label, { min: 1, max: QUESTION_LIMITS.reference, singleLine: true });
}

/** `POST /questions`. */
export function parseCreateQuestion(body: unknown): CreateQuestionInput {
	const obj = asObject(body, "question");
	onlyKeys(
		obj,
		[
			"projectId",
			"runId",
			"externalKey",
			"title",
			"body",
			"options",
			"recommendedOptionId",
			"labels",
			"links",
		],
		"question",
	);
	const options = list(obj.options, "options", QUESTION_LIMITS.options).map(parseOption);
	if (options.length === 0) throw new ValidationError("options must have at least one entry");
	assertUnique(
		options.map((o) => o.id),
		"options",
	);
	const labels = obj.labels === undefined ? [] : list(obj.labels, "labels", QUESTION_LIMITS.labels);
	const parsedLabels = labels.map(parseLabel);
	assertUnique(
		parsedLabels.map((l) => l.id),
		"labels",
	);
	const recommended =
		obj.recommendedOptionId === undefined || obj.recommendedOptionId === null
			? null
			: choiceId(obj.recommendedOptionId, "recommendedOptionId");
	if (recommended !== null && !options.some((o) => o.id === recommended)) {
		throw new ValidationError("recommendedOptionId must name one of the options");
	}
	return {
		projectId: reference(obj.projectId, "projectId"),
		runId: obj.runId === undefined || obj.runId === null ? null : reference(obj.runId, "runId"),
		externalKey: text(obj.externalKey, "externalKey", {
			min: 1,
			max: QUESTION_LIMITS.externalKey,
			singleLine: true,
		}),
		title: text(obj.title, "title", { min: 1, max: QUESTION_LIMITS.title, singleLine: true }),
		body: text(obj.body, "body", { maxBytes: QUESTION_LIMITS.body }),
		options,
		recommendedOptionId: recommended,
		labels: parsedLabels,
		links: parseLinks(obj.links, "links"),
	};
}

/** `POST /questions/:id/answer`. */
export function parseAnswer(body: unknown): AnswerInput {
	const obj = asObject(body, "answer");
	onlyKeys(obj, ["optionId", "note", "labels"], "answer");
	const labels =
		obj.labels === undefined || obj.labels === null
			? []
			: list(obj.labels, "labels", QUESTION_LIMITS.labels).map((l, i) =>
					text(l, `labels[${i}]`, { min: 1, max: 64, singleLine: true }),
				);
	assertUnique(labels, "labels");
	return {
		optionId: text(obj.optionId, "optionId", { min: 1, max: 64, singleLine: true }),
		note: optionalText(obj.note, "note", { maxBytes: QUESTION_LIMITS.note }),
		labels,
	};
}

/** `POST /questions/:id/withdraw`. */
export function parseWithdraw(body: unknown): WithdrawInput {
	const obj = asObject(body, "withdrawal");
	onlyKeys(obj, ["by", "note"], "withdrawal");
	if (!isQuestionWithdrawnBy(obj.by)) {
		throw new ValidationError("by must be 'console' or 'controller'");
	}
	return { by: obj.by, note: optionalText(obj.note, "note", { maxBytes: QUESTION_LIMITS.note }) };
}

/** `POST /questions/:id/outcome`. */
export function parseOutcome(body: unknown): OutcomeInput {
	const obj = asObject(body, "outcome");
	onlyKeys(obj, ["key", "body", "links"], "outcome");
	return {
		key: text(obj.key, "key", { min: 1, max: QUESTION_LIMITS.outcomeKey, singleLine: true }),
		body: text(obj.body, "body", { maxBytes: QUESTION_LIMITS.outcomeBody }),
		links: parseLinks(obj.links, "links"),
	};
}

/** `GET /questions?state=&projectId=`. An empty parameter means no filter. */
export function parseListFilter(params: URLSearchParams): QuestionListFilter {
	const state = params.get("state");
	const projectId = params.get("projectId");
	if (state !== null && state !== "" && !isQuestionState(state)) {
		throw new ValidationError("state must be one of open, answered, withdrawn");
	}
	return {
		...(state !== null && state !== "" ? { state: state as QuestionState } : {}),
		...(projectId !== null && projectId !== "" ? { projectId } : {}),
	};
}
