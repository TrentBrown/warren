/**
 * The per-command half of the warren.cli/v1 contract (warren#22): what each
 * command emits under `--json`, and the rules paragraph. `src/cli/reference.ts`
 * renders both into the generated `docs/cli-reference.md`, and `warren prime`
 * carries them. A test fails while a runnable command has no entry, so a new
 * command (`warren steer`, `warren runs`, ...) must add one here.
 */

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
	"Reads bounded pages (`GET /runs/:id/events?since=&limit=`) in every output mode, polling about once a second until the run is terminal plus one more interval. `cursor` is an opaque string, today the `seq` of the last emitted event: pass it to `--after` to resume (a bare `<seq>` also works, like `--from-seq`). Resuming emits each later event exactly once, with no window or bound, because each event of a run has a unique `seq` and events become visible in `seq` order. A cursor printed before warren#26 (`<seq>:<ids>`) still resumes without loss; while its listed events remain ahead, cursors take the form `<seq>~<ids>`. The terminal record carries `cursor`: the last emitted, else the `--after` value, else `null`. A SIGINT detach ends with a `result` (`detached: true`, exit 130); a read failure with an `error` record that carries `cursor`.";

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
	{
		command: "doctor relay",
		...ONE_SHOT,
		result: "{mode, asOf, paths, dispatch}",
		notes:
			"Recorded operator evidence only. Exit 0 when dispatch is permitted, 1 when locked or unavailable, 3 on connection failure and 4 on authentication failure.",
	},
	{
		command: "doctor k8s",
		...ONE_SHOT,
		result: "{ok, checks: [{name, ok, message, hint?}]}",
		notes:
			"A failed or inconclusive check still returns a `result` with `data.ok` false, named checks and corrective hints (exit 1). Invalid usage emits `error` (exit 2).",
	},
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
		result:
			"the terminal run document (--summary: the run summary); exit 1 unless succeeded. --parent: {coordinatorId, runs: [changed worker summaries], total, needsAttention, cursor, timedOut}; exit 0 on a change and on timeout",
		notes:
			"`wait --parent` polls the worker list every 5 s until a worker changes (state, failureReason, prUrl, prState, endedAt, `attention`, its open questions, or a new Warren lifecycle event such as a steer) or `--timeout` passes (default 30m, at most 24h). Without `--changed-since` the first read is the baseline. On timeout `runs` is empty and `timedOut` is true. Both returns carry `cursor`: pass it to the next `wait --parent --changed-since` or `runs --parent --changed-since`.",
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
		command: "coordinator start",
		...ONE_SHOT,
		result: "{coordinator: {id, label, createdAt, createdBy}}",
	},
	{
		command: "coordinator show",
		...ONE_SHOT,
		result: "{coordinator: {id, label, createdAt, createdBy}}",
	},
	{ command: "coordinator list", ...ONE_SHOT, result: "{coordinators: [...]}, newest first" },
	...["questions", "questions list"].map((command) => ({
		command,
		...ONE_SHOT,
		result: "{questions: [question records], possiblyTruncated}",
		notes:
			"Oldest first. Warren applies `--state` before returning up to 500 questions. The CLI matches `--run` within that window. At the limit, `possiblyTruncated` is true even if the run has no visible matches.",
	})),
	{
		command: "questions show",
		...ONE_SHOT,
		result:
			"{question: {id, projectId, runId, externalKey, title, body, options, recommendedOptionId, labels, links, state, answer, withdrawal, outcomes, createdAt, updatedAt}}",
		notes: "Each option has an ID and label and may include a description and `noteRequired`.",
	},
	{
		command: "questions answer",
		...ONE_SHOT,
		result: "{question} as in questions show, with the recorded answer",
		notes:
			"Relay only the human's explicit `--option` and optional `--note`. Leave governed decisions and grants to their controller. Requires a matching standard run with no workflow tag. Warren refuses invalid choices, missing required notes and answers to closed questions. If delivery is uncertain, check `questions show` before acting.",
	},
	{
		command: "runs",
		...ONE_SHOT,
		result:
			"--parent: {coordinatorId, runs: [worker summary with attention and steers], total, needsAttention, cursor}; otherwise the GET /runs body {runs, total, limit, offset, ...}",
		notes:
			"Each worker's `steers` lists its steer summaries `{id, kind, disposition, sentAt, senderKind, coordinatorId}`, oldest first, and a new steer lists the worker again. Each worker's `attention` lists what needs a human, in order: `question` (an open question names it), `failed`, `pr_ready` (succeeded with an open PR), `stalled` (unfinished with no run event for the project's `attention.stallAfterMinutes`, default 20). `needsAttention` counts the listed workers with any. Pass `cursor` to `--changed-since` (with the same `--parent`) to list only workers that are new or whose state, failureReason, prUrl, prState, endedAt, attention or open questions changed, or that recorded a new Warren lifecycle event (a namespaced kind such as `steer.sent`); the cursor is opaque (`c1.`), holds no server state, and survives a restart.",
	},
	{
		command: "steer",
		...ONE_SHOT,
		result:
			"{steer: {id, runId, sentAt, principal, sender, kind, kindSource, body, questionId, workflowId, runCoordinatorId, runWorkflowId, priority, disposition, messageId, grantQuestionId}, message?, grantRequest?}",
		notes:
			'Exit 0 when the steer was delivered. A scope change is always refused: the `result` record carries `steer.disposition: "refused"` and the `grantRequest` question, and the exit code is 1. `--parent` without `--kind`, an unknown `--kind` or `--priority`, and `--from` with `--parent` are usage errors (exit 2) and send nothing. A server refusal prints one `error` record with the server\'s code (for example `steer_not_coordinator_worker`, `steer_question_not_answerable`, `steer_workflow_mismatch`, `run_steer_limit`).',
	},
	{ command: "steers", ...ONE_SHOT, result: "{steers: [steer record]}, oldest first" },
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
