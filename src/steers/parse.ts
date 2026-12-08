/**
 * Request parsing for steering authority (docs/design/steering-authority.md):
 * the shape rules of `POST /runs/:id/steer` and the dispatch-time
 * `workflowId` tag. Every rule here is a 400 that stores nothing; lookups
 * (run, coordinator, question) and conflicts live in `./service.ts`.
 */

import { ValidationError } from "../core/errors.ts";
import { isId } from "../core/ids.ts";
import { INBOX_PRIORITIES, type InboxPriority } from "../core/wire.ts";
import {
	STEER_BODY_MAX_BYTES,
	STEER_FROM_ACTOR_MAX_CHARS,
	STEER_KINDS,
	type SteerKind,
	type SteerKindSource,
	WORKFLOW_ID_MAX_CHARS,
} from "../core/wire-steer.ts";

/** A parsed steer request. */
export interface SteerRequest {
	readonly body: string;
	readonly kind: SteerKind;
	readonly kindSource: SteerKindSource;
	readonly coordinatorId: string | null;
	readonly fromActor: string | null;
	readonly questionId: string | null;
	readonly workflowId: string | null;
	readonly priority: InboxPriority;
}

const STEER_FIELDS: ReadonlySet<string> = new Set([
	"body",
	"kind",
	"coordinatorId",
	"fromActor",
	"questionId",
	"workflowId",
	"priority",
]);

const UTF8 = new TextEncoder();
// biome-ignore lint/suspicious/noControlCharactersInRegex: the class IS the control characters
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The optional opaque workflow tag on a steer or a dispatch. Absent is none;
 * an explicit null, a non-string, a blank or over-long value, or a control
 * character is a 400.
 */
export function parseWorkflowId(raw: unknown): string | null {
	if (raw === undefined) return null;
	if (typeof raw !== "string" || raw.trim() === "") {
		throw new ValidationError(
			"field 'workflowId' must be a non-blank string when present (omit it for none)",
		);
	}
	if (Array.from(raw).length > WORKFLOW_ID_MAX_CHARS || CONTROL.test(raw)) {
		throw new ValidationError(
			`field 'workflowId' must be at most ${WORKFLOW_ID_MAX_CHARS} characters, without control characters`,
		);
	}
	return raw;
}

function parseBody(raw: unknown): string {
	if (typeof raw !== "string" || raw.trim() === "") {
		throw new ValidationError("steer body cannot be empty");
	}
	if (UTF8.encode(raw).byteLength > STEER_BODY_MAX_BYTES) {
		throw new ValidationError(`steer body must be at most ${STEER_BODY_MAX_BYTES} bytes of UTF-8`);
	}
	// Postgres text cannot hold U+0000, so neither dialect accepts it.
	if (raw.includes("\u0000")) throw new ValidationError("steer body must not contain NUL");
	return raw;
}

function parseKind(raw: unknown): SteerKind | null {
	if (raw === undefined) return null;
	if (typeof raw !== "string" || !(STEER_KINDS as readonly string[]).includes(raw)) {
		throw new ValidationError(`field 'kind' must be one of: ${STEER_KINDS.join(", ")}`, {
			recoveryHint: `Use one of: ${STEER_KINDS.join(", ")}.`,
		});
	}
	return raw as SteerKind;
}

function parseCoordinatorId(raw: unknown): string | null {
	if (raw === undefined) return null;
	if (!isId("coordinator", raw)) {
		throw new ValidationError("field 'coordinatorId' must be a coordinator ID (crd_…)", {
			recoveryHint: "omit it for an operator steer",
		});
	}
	return raw;
}

function parseQuestionId(raw: unknown): string | null {
	if (raw === undefined) return null;
	if (!isId("question", raw)) {
		throw new ValidationError("field 'questionId' must be a question ID (qst_…)");
	}
	return raw;
}

/** Legacy fields keep their old leniency: an explicit null reads as absent. */
function parseFromActor(raw: unknown): string | null {
	if (raw === undefined || raw === null) return null;
	if (typeof raw !== "string" || raw.trim() === "") {
		throw new ValidationError("field 'fromActor' must be a non-blank string when present");
	}
	if (Array.from(raw).length > STEER_FROM_ACTOR_MAX_CHARS || CONTROL.test(raw)) {
		throw new ValidationError(
			`field 'fromActor' must be at most ${STEER_FROM_ACTOR_MAX_CHARS} characters, without control characters`,
		);
	}
	return raw;
}

function parsePriority(raw: unknown): InboxPriority {
	if (raw === undefined || raw === null) return "normal";
	if (typeof raw !== "string" || !(INBOX_PRIORITIES as readonly string[]).includes(raw)) {
		throw new ValidationError(`field 'priority' must be one of: ${INBOX_PRIORITIES.join(", ")}`, {
			recoveryHint: `Use one of: ${INBOX_PRIORITIES.join(", ")}.`,
		});
	}
	return raw as InboxPriority;
}

/** Combination rules: who may default the kind, and which kinds take a question. */
function checkCombination(
	kind: SteerKind | null,
	coordinatorId: string | null,
	fromActor: string | null,
	questionId: string | null,
): void {
	if (coordinatorId !== null && fromActor !== null) {
		throw new ValidationError("send either 'coordinatorId' or 'fromActor', not both", {
			recoveryHint: "a coordinator steer is attributed to the coordinator record",
		});
	}
	if (coordinatorId !== null && kind === null) {
		throw new ValidationError("a coordinator steer must state its 'kind'", {
			recoveryHint: `Use one of: ${STEER_KINDS.join(", ")}.`,
		});
	}
	if ((kind ?? "guidance") === "answer" && questionId === null) {
		throw new ValidationError("an answer steer needs 'questionId' (the open question it answers)");
	}
	if ((kind ?? "guidance") !== "answer" && questionId !== null) {
		throw new ValidationError("'questionId' is only accepted on an answer steer");
	}
}

/** `POST /runs/:id/steer` body. */
export function parseSteerRequest(body: Readonly<Record<string, unknown>>): SteerRequest {
	for (const key of Object.keys(body)) {
		if (!STEER_FIELDS.has(key)) throw new ValidationError(`unknown field '${key}'`);
	}
	const text = parseBody(body.body);
	const kind = parseKind(body.kind);
	const coordinatorId = parseCoordinatorId(body.coordinatorId);
	const fromActor = parseFromActor(body.fromActor);
	const questionId = parseQuestionId(body.questionId);
	checkCombination(kind, coordinatorId, fromActor, questionId);
	return {
		body: text,
		kind: kind ?? "guidance",
		kindSource: kind === null ? "default" : "declared",
		coordinatorId,
		fromActor,
		questionId,
		workflowId: parseWorkflowId(body.workflowId),
		priority: parsePriority(body.priority),
	};
}
