/**
 * `warren db scrub-events` — the credential backfill for rows stored before
 * warren#8 (warren#18). The pass itself lives in
 * `src/db/maintenance/scrub-stored-credentials.ts`; this is its operator
 * surface.
 *
 * It runs on the warren host, beside `warren serve`, against the same
 * database (`WARREN_DB_URL`, else `WARREN_DB_PATH`, else
 * `<WARREN_DATA_DIR>/warren.db`, as `withCliDb` resolves it). The env-value
 * rule redacts this process's own secret-named env values, so run it with
 * the server's environment exported. The first output line names those
 * variables (never their values) and warns when there are none.
 *
 * It opens the database without running migrations: a maintenance command
 * must not migrate a live database. A SQLite path with no file behind it is
 * refused rather than created. The server is expected to run warren#8
 * or later already, so new rows arrive scrubbed.
 *
 * Output is NDJSON on stdout: a `start` line, one `batch` line per batch
 * (the resume point is its `table` and `lastId`), and a final `done` line
 * with per-table counts. No payload value is ever printed.
 */

import { existsSync } from "node:fs";
import { type AnyWarrenDb, openDatabase } from "../../db/client.ts";
import {
	DEFAULT_SCRUB_BATCH_SIZE,
	DEFAULT_SCRUB_PAUSE_MS,
	MAX_SCRUB_BATCH_SIZE,
	MAX_SCRUB_PAUSE_MS,
	SCRUB_TABLES,
	type ScrubTable,
	scrubStoredCredentials,
} from "../../db/maintenance/scrub-stored-credentials.ts";
import { parseDatabaseUrl } from "../../db/url.ts";
import {
	buildPersistedEnvSecretPattern,
	persistedEnvSecretNames,
} from "../../observability/event-scrub.ts";
import { resolveDbUrl } from "../context.ts";
import {
	type CliContext,
	commandFailure,
	EXIT_RUN_FAILED,
	EXIT_SUCCESS,
	emitProgress,
	isJsonMode,
	usageFailure,
	writeJsonLine,
	writeResult,
} from "../output.ts";

export interface ScrubEventsFlags {
	readonly dryRun?: boolean;
	/** `events`, `tool_calls` or `all` (default). */
	readonly table?: string;
	readonly afterId?: string;
	readonly batchSize?: string;
	readonly pauseMs?: string;
}

export interface ScrubEventsDeps {
	/** Open the database; defaults to the resolved URL without migrations. */
	readonly open?: (url: string) => Promise<AnyWarrenDb>;
	readonly sleep?: (ms: number) => Promise<void>;
}

interface ParsedFlags {
	readonly dryRun: boolean;
	readonly tables: readonly ScrubTable[];
	readonly afterId: number | undefined;
	readonly batchSize: number;
	readonly pauseMs: number;
}

function parseCount(
	flag: string,
	raw: string | undefined,
	fallback: number,
	min: number,
	max: number,
): number {
	if (raw === undefined) return fallback;
	const value = Number(raw);
	if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
		throw new Error(`${flag} needs an integer from ${min} to ${max}; got '${raw}'`);
	}
	return value;
}

function parseTables(raw: string | undefined): readonly ScrubTable[] {
	if (raw === undefined || raw === "all") return SCRUB_TABLES;
	const table = SCRUB_TABLES.find((t) => t === raw);
	if (table === undefined) {
		throw new Error(`--table must be one of ${[...SCRUB_TABLES, "all"].join(", ")}; got '${raw}'`);
	}
	return [table];
}

export function parseScrubEventsFlags(flags: ScrubEventsFlags): ParsedFlags {
	const tables = parseTables(flags.table);
	const afterId =
		flags.afterId === undefined
			? undefined
			: parseCount("--after-id", flags.afterId, 0, 0, Number.MAX_SAFE_INTEGER);
	if (afterId !== undefined && tables.length !== 1) {
		throw new Error("--after-id needs --table events or --table tool_calls");
	}
	return {
		dryRun: flags.dryRun === true,
		tables,
		afterId,
		batchSize: parseCount(
			"--batch-size",
			flags.batchSize,
			DEFAULT_SCRUB_BATCH_SIZE,
			1,
			MAX_SCRUB_BATCH_SIZE,
		),
		pauseMs: parseCount("--pause-ms", flags.pauseMs, DEFAULT_SCRUB_PAUSE_MS, 0, MAX_SCRUB_PAUSE_MS),
	};
}

export async function runScrubEvents(
	context: CliContext,
	flags: ScrubEventsFlags,
	deps: ScrubEventsDeps = {},
): Promise<{ readonly exitCode: number }> {
	let parsed: ParsedFlags;
	try {
		parsed = parseScrubEventsFlags(flags);
	} catch (err) {
		return { exitCode: usageFailure(context, err instanceof Error ? err.message : String(err)) };
	}
	const envSecretNames = persistedEnvSecretNames(context.env);
	if (envSecretNames.length === 0) {
		context.stdio.stderr.write(
			"warren: no secret-named env values are set, so only credential shapes and " +
				"credential-named keys will be redacted. Export the server's environment first.\n",
		);
	}
	const { url } = resolveDbUrl(context.env);
	// SQLite creates a missing file on open. A maintenance command pointed at
	// the wrong place must stop instead of scanning a new, empty database.
	const target = parseDatabaseUrl(url);
	if (target.dialect === "sqlite" && target.path !== ":memory:" && !existsSync(target.path)) {
		const missing = new Error(
			`no database at ${target.path}. Set WARREN_DB_URL, WARREN_DB_PATH or ` +
				"WARREN_DATA_DIR to the server's database.",
		);
		return commandFailure(context, missing, { exitCode: EXIT_RUN_FAILED });
	}
	const db = await (deps.open ?? ((u: string) => openDatabase({ url: u, skipMigrations: true })))(
		url,
	);
	try {
		const report = scrubReporter(context);
		report("start", {
			dryRun: parsed.dryRun,
			dialect: db.dialect,
			tables: parsed.tables,
			envSecretNames,
		});
		const reports = await scrubStoredCredentials(db, {
			tables: parsed.tables,
			dryRun: parsed.dryRun,
			envSecretPattern: buildPersistedEnvSecretPattern(context.env),
			...(parsed.afterId !== undefined ? { afterId: parsed.afterId } : {}),
			batchSize: parsed.batchSize,
			pauseMs: parsed.pauseMs,
			onBatch: (progress) => report("batch", progress),
			...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}),
		});
		report("done", { ok: true, dryRun: parsed.dryRun, tables: reports });
		return { exitCode: EXIT_SUCCESS };
	} finally {
		await db.close().catch(() => undefined);
	}
}

/**
 * Write one stage of the scrub: an `event`-tagged NDJSON line by default, or
 * under `--json` a `progress` record for `start`/`batch` and the `result`
 * record for `done` (warren#22).
 */
function scrubReporter(context: CliContext): (stage: string, data: object) => void {
	return (stage, data) => {
		if (!isJsonMode(context)) {
			writeJsonLine(context.stdio.stdout, { event: stage, ...data });
		} else if (stage === "done") {
			writeResult(context, data);
		} else {
			emitProgress(context, stage, data);
		}
	};
}
