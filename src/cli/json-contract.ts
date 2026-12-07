/**
 * The `warren.cli/v1` machine-readable output contract (warren#22).
 *
 * `--json` (the same as `--output json`) turns every command's stdout into
 * NDJSON records of one versioned shape. This module owns that shape: the
 * record types, the builders every command writes through, and
 * {@link JSON_CONTRACT}, the per-command table of what each command emits.
 * `docs/cli-json-output.md` is the written contract; a test holds the doc,
 * this table and the live program to the same command list, so a new
 * command (`warren steer`, `warren runs`, ...) must add an entry here and a
 * row there.
 *
 * This module imports nothing from `output.ts`; `output.ts` imports it.
 */

/** The schema tag on every record. A breaking change bumps it. */
export const CLI_JSON_SCHEMA = "warren.cli/v1";

/** The four record types, in the order a streaming command can emit them. */
export const JSON_RECORD_TYPES = ["progress", "event", "result", "error"] as const;
export type JsonRecordType = (typeof JSON_RECORD_TYPES)[number];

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
export const CLI_ERROR_CODES = {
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

/* -------------------------------------------------------------------------
 * The per-command table. Each entry names the records a command emits in
 * json mode; `docs/cli-json-output.md` has the same rows in prose.
 * ------------------------------------------------------------------------- */

export interface JsonContractEntry {
	/** Full command path, as `collectCommandReference` names it. */
	readonly command: string;
	/** `one-shot`: exactly one terminal record. `streaming`: records, then one. */
	readonly kind: "one-shot" | "streaming";
	/** `progress` stages the command can emit, in order. */
	readonly progress: readonly string[];
	/** True when the command emits `event` records (with cursors). */
	readonly events: boolean;
	/** What `data` holds in the `result` record. */
	readonly result: string;
	/** Command-specific rules (cursor, logging) rendered after the records. */
	readonly notes?: string;
}

const ONE_SHOT = { kind: "one-shot", progress: [], events: false } as const;

const TAIL_NOTES =
	"Reads bounded pages (`GET /runs/:id/events?since=&limit=`) in every output mode, polling about once a second until the run is terminal plus one more interval. `cursor` is an opaque string (usually `<seq>:<id>`): pass it to `--after` to resume (a bare `<seq>` also works, like `--from-seq`). Resuming emits each event once, including events that share a `seq` and events stored late, except an event stored after 17 or more newer events of the run (the accepted bound). The terminal record carries `cursor`: the last emitted, else the `--after` value, else `null`. A SIGINT detach ends with a `result` (`detached: true`, exit 130); a read failure with an `error` record that carries `cursor`.";

const SERVER_LOG_NOTE =
	"json mode boots the in-process server with `WARREN_LOG_LEVEL=silent` (its logger writes to stdout); a different explicit `WARREN_LOG_LEVEL` exits 2 before boot.";

/** Every runnable command and what it emits under `--json`. */
export const JSON_CONTRACT: readonly JsonContractEntry[] = [
	{
		command: "add-project",
		...ONE_SHOT,
		result: "{ok, project: {id, gitUrl, localPath, defaultBranch, addedAt}}",
	},
	{
		command: "run",
		kind: "streaming",
		progress: ["spawned"],
		events: true,
		result:
			"{runId, state, failureReason, prUrl}; after a SIGINT detach: {runId, detached, cursor}",
		notes:
			"Exit 1 unless the run succeeded. A run that is not terminal in time ends with an `error` record (`wait_timeout`). Each `event` record's `cursor` is a valid `warren tail <runId> --after` value.",
	},
	{
		command: "init",
		...ONE_SHOT,
		result: "{ok, scaffolded: {project | root, files, defaultRole}}",
	},
	{
		command: "config migrate",
		...ONE_SHOT,
		result: "{ok, migrated: {project | root, removed, written, previewHoisted}}",
	},
	{ command: "doctor", ...ONE_SHOT, result: "{ok, checks: [{name, ok, message, hint?}]}" },
	{ command: "db migrate-to-postgres", ...ONE_SHOT, result: "{ok, tables}" },
	{
		command: "db scrub-events",
		kind: "streaming",
		progress: ["start", "batch"],
		events: false,
		result: "{ok, dryRun, tables}",
	},
	{
		command: "plan run",
		kind: "streaming",
		progress: ["dispatched"],
		events: true,
		result:
			"{planRunId, state}; with --no-follow: {planRun, children}; after a SIGINT detach: {planRunId, detached}",
		notes:
			"Each `event` record's `cursor` belongs to that child run (`runId`) and is a valid `warren tail <runId> --after` value.",
	},
	{
		command: "plan cancel",
		...ONE_SHOT,
		result: "{planRun, cancelledChild, alreadyTerminal}",
	},
	{ command: "plan status", ...ONE_SHOT, result: "{planRun, children, runs}" },
	{ command: "plan list", ...ONE_SHOT, result: "{planRuns: [...]}" },
	{ command: "projects", ...ONE_SHOT, result: "{projects: [{id, gitUrl, defaultBranch}]}" },
	{ command: "show", ...ONE_SHOT, result: "the run document (--summary: the run summary)" },
	{
		command: "wait",
		...ONE_SHOT,
		result: "the terminal run document (--summary: the run summary); exit 1 unless succeeded",
	},
	{
		command: "tail",
		kind: "streaming",
		progress: [],
		events: true,
		result: "{runId, cursor, events, follow, detached}",
		notes: TAIL_NOTES,
	},
	{ command: "cancel", ...ONE_SHOT, result: "{state, alreadyTerminal, sandboxRun}" },
	{
		command: "login",
		...ONE_SHOT,
		result: "{command, ok, baseUrl, identity, capabilities, configPath, tokenLength}",
	},
	{
		command: "prime",
		...ONE_SHOT,
		result: "{command, version, commands, env, exitCodes, workflows, jsonContract}",
	},
	{
		command: "serve",
		kind: "streaming",
		progress: ["listening"],
		events: false,
		result: "{url} after shutdown",
		notes: SERVER_LOG_NOTE,
	},
	{
		command: "up",
		kind: "streaming",
		progress: ["runtime", "listening", "logged-in", "ui"],
		events: false,
		result: "{url} after shutdown; docker guidance path: {guidance}",
		notes: `${SERVER_LOG_NOTE} \`up --json\` skips the credential wizard and the browser.`,
	},
];

/**
 * The contract rules, as one paragraph: rendered into the `--json` row of
 * the generated reference and carried by `warren prime`.
 */
export const JSON_CONTRACT_RULES =
	"Each stdout line is one JSON object `{schema: \"warren.cli/v1\", type, command, ...}`, where `command` is the full command path. `type` is `result` (`data`), `error` (`exitCode`, `error: {code, message, hint?}`), `event` (`runId`, `cursor`, `data`: the run event unchanged) or `progress` (`stage`, `data`). A one-shot command prints exactly 1 `result` or `error` record; a streaming command prints `progress` and `event` records, then exactly 1 `result` or `error` (none only when the process is killed). `result` means the command did its job; it can still exit non-zero (`wait` on a failed run, `doctor` with a failed check). `error.exitCode` equals the process exit code, and exit codes are unchanged (see Exit codes). `error.code` is the error's own code where it has one (server envelope codes, `warren_unreachable`, `wait_timeout`, `validation_error`), otherwise `usage_error` (exit 2) or `command_failed`. Commander parse errors also print an `error` record when `--json` or `--output json` is on the command line; `--help` and `--version` print text. v1 may add fields; existing fields keep their meaning. Each command's records are listed under it. Guide: [cli-json-output.md](cli-json-output.md).";

/** The one-paragraph `--json` line for a command's reference entry. */
export function contractLine(entry: JsonContractEntry): string {
	const parts: string[] = [];
	if (entry.progress.length > 0) {
		parts.push(
			`\`progress\` records (\`stage\`: ${entry.progress.map((p) => `\`${p}\``).join(", ")})`,
		);
	}
	if (entry.events) parts.push("`event` records with `cursor`");
	const lead =
		parts.length === 0 ? "one `result` record" : `${parts.join(", ")}, then one \`result\` record`;
	const notes = entry.notes !== undefined ? ` ${entry.notes}` : "";
	return `**\`--json\`:** ${lead}; \`data\`: \`${entry.result}\`. Failures end with an \`error\` record.${notes}`;
}

/** The contract entry for `command`, or `undefined` when none exists. */
export function contractEntry(command: string): JsonContractEntry | undefined {
	return JSON_CONTRACT.find((entry) => entry.command === command);
}
