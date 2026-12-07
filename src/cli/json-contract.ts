/**
 * The `warren.cli/v1` machine-readable output contract (warren#22).
 *
 * `--json` (the same as `--output json`) turns every command's stdout into
 * NDJSON records of one versioned shape. This module owns that shape: the
 * record types, the builders every command writes through, and the error
 * code rule. The per-command table (what each command emits) and the rules
 * text the generated reference renders live in `./json-contract-table.ts`;
 * a new command (`warren steer`, `warren runs`, ...) adds an entry there.
 *
 * This module imports nothing from `output.ts`; `output.ts` imports it.
 */

/** The schema tag on every record. A breaking change bumps it. */
export const CLI_JSON_SCHEMA = "warren.cli/v1";

interface RecordBase {
	readonly schema: typeof CLI_JSON_SCHEMA;
	/** The full command path, e.g. `show`, `plan status`, `db scrub-events`. */
	readonly command: string;
}

/** The command finished its job. The exit code can still be non-zero. */
export interface JsonResultRecord extends RecordBase {
	readonly type: "result";
	readonly data: unknown;
}

/** The machine-readable half of a failure. */
export interface JsonErrorBody {
	readonly code: string;
	readonly message: string;
	readonly hint?: string;
}

/** The command could not finish. `exitCode` equals the process exit code. */
export interface JsonErrorRecord extends RecordBase {
	readonly type: "error";
	readonly exitCode: number;
	readonly error: JsonErrorBody;
	/** `tail` only: where to resume (`null` when nothing was emitted). */
	readonly cursor?: string | null;
}

/** One run event, unchanged, with the cursor that resumes after it. */
export interface JsonEventRecord extends RecordBase {
	readonly type: "event";
	readonly runId: string;
	readonly cursor: string;
	readonly data: unknown;
}

/** A milestone of a streaming command, before its terminal record. */
export interface JsonProgressRecord extends RecordBase {
	readonly type: "progress";
	readonly stage: string;
	readonly data: unknown;
}

export type JsonRecord = JsonResultRecord | JsonErrorRecord | JsonEventRecord | JsonProgressRecord;

/** The CLI's own error codes, used when an error carries no code of its own. */
const CLI_ERROR_CODES = {
	usage: "usage_error",
	failed: "command_failed",
} as const;

export function resultRecord(command: string, data: unknown): JsonResultRecord {
	return { schema: CLI_JSON_SCHEMA, type: "result", command, data };
}

export function errorRecord(
	command: string,
	exitCode: number,
	error: JsonErrorBody,
	cursor?: string | null,
): JsonErrorRecord {
	return {
		schema: CLI_JSON_SCHEMA,
		type: "error",
		command,
		exitCode,
		error,
		...(cursor !== undefined ? { cursor } : {}),
	};
}

export function eventRecord(
	command: string,
	runId: string,
	cursor: string,
	data: unknown,
): JsonEventRecord {
	return { schema: CLI_JSON_SCHEMA, type: "event", command, runId, cursor, data };
}

export function progressRecord(command: string, stage: string, data: unknown): JsonProgressRecord {
	return { schema: CLI_JSON_SCHEMA, type: "progress", command, stage, data };
}

/**
 * The `error` body for a thrown value. The error's own string `code` wins
 * (server envelope codes, `warren_unreachable`, `wait_timeout`,
 * `validation_error`); otherwise the CLI code that matches the exit code.
 */
export function errorBody(err: unknown, usage: boolean): JsonErrorBody {
	const fallback = usage ? CLI_ERROR_CODES.usage : CLI_ERROR_CODES.failed;
	if (!(err instanceof Error)) return { code: fallback, message: String(err) };
	const code = (err as Error & { code?: unknown }).code;
	const hint = (err as Error & { recoveryHint?: unknown }).recoveryHint;
	return {
		code:
			typeof code === "string" && code !== "" && !code.startsWith("commander.") ? code : fallback,
		message: err.message,
		...(typeof hint === "string" && hint !== "" ? { hint } : {}),
	};
}
