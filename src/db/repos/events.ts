/**
 * Repository for the `events` table.
 *
 * A run's events come from two authors: the bridge stores the sandbox's stream
 * (docs/design/runtime-and-supervisor.md), and Warren writers (steer, reap,
 * watchdog, stamps, ...) append their own notices. `append` assigns every row
 * the run's next `seq` (column `sandbox_event_seq`, the wire `seq`) at insert
 * time, so `seq` is unique per run and rows become visible in increasing
 * `seq` order (warren#26). The bridge's rows also keep the sandbox's own seq
 * in `source_seq`, which is the bridge's resume cursor.
 */

import { and, asc, desc, eq, gt, inArray, isNull, like, ne, or, sql } from "drizzle-orm";
import { USAGE_ENVELOPE_TYPES } from "../../core/usage-shape.ts";
import {
	instancePersistedEnvSecretPattern,
	scrubPersistedPayload,
} from "../../observability/event-scrub.ts";
import type { SqliteDrizzleDb } from "../client.ts";
import type { EventRow, EventStream } from "../schema.ts";
import type { DrizzleAdapter } from "./drizzle-adapter.ts";

export interface AppendEventInput {
	runId: string;
	/**
	 * The sandbox's own event seq, set only by the bridge (warren#26). The
	 * row's `seq` is never chosen by the caller: `append` assigns it.
	 */
	sourceSeq?: number | null;
	ts: string;
	kind: string;
	stream?: EventStream | null;
	/**
	 * Parse-boundary provenance (warren-5a07). Threaded from the stream
	 * view's `origin`; NULL on historical rows and on warren-authored
	 * internal appends reads as unknown — never fold into a real bucket.
	 */
	origin?: string | null;
	payload: unknown;
}

/**
 * Recursively replace U+0000 with U+FFFD in every string of an event
 * payload (warren-fb5e). Postgres jsonb cannot store U+0000 and rejects
 * the whole insert with 'unsupported Unicode escape sequence'; walking
 * the value (not JSON.stringify/replace) leaves a literal six-character
 * `\u0000` escape-sequence text untouched. Applied on both dialects so
 * sqlite and postgres behave identically.
 */
function sanitizeNulBytes(value: unknown): unknown {
	if (typeof value === "string") return value.split("\u0000").join("\uFFFD");
	if (Array.isArray(value)) return value.map(sanitizeNulBytes);
	if (value !== null && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) out[k] = sanitizeNulBytes(v);
		return out;
	}
	return value;
}

/**
 * How many times `append` retries after losing the seq race to an insert
 * from another process (in-process appends to one run are serialized, so
 * they never race).
 */
export const APPEND_SEQ_ATTEMPTS = 8;

/** The tail of each run's in-process append chain (warren#26). */
const runAppendTails = new Map<string, Promise<unknown>>();

/**
 * Run `fn` after every earlier append to `runId` in this process settled.
 * One chain per run; the entry is removed once its last append settles, so
 * the map holds only runs with an append in flight.
 */
function withRunAppendLock<T>(runId: string, fn: () => Promise<T>): Promise<T> {
	const previous = runAppendTails.get(runId) ?? Promise.resolve();
	const result = previous.then(fn, fn);
	const tail = result.catch(() => {});
	runAppendTails.set(runId, tail);
	void tail.then(() => {
		if (runAppendTails.get(runId) === tail) runAppendTails.delete(runId);
	});
	return result;
}

export interface EventsRepoOptions {
	/**
	 * The env-value matcher for {@link scrubPersistedPayload}. Absent means
	 * this instance's env ({@link instancePersistedEnvSecretPattern}); `null` means
	 * shape and key redaction only, so tests need not touch `process.env`.
	 */
	readonly envSecretPattern?: RegExp | null;
}

export class EventsRepo {
	constructor(
		private readonly adapter: DrizzleAdapter,
		private readonly options: EventsRepoOptions = {},
	) {}

	private envSecretPattern(): RegExp | null {
		const { envSecretPattern } = this.options;
		return envSecretPattern === undefined ? instancePersistedEnvSecretPattern() : envSecretPattern;
	}

	private get db(): SqliteDrizzleDb {
		return this.adapter.drizzle as SqliteDrizzleDb;
	}

	private get events() {
		return this.adapter.schema.events;
	}

	/**
	 * Insert one event row and assign it the run's next `seq` (warren#26).
	 *
	 * The seq is computed inside the INSERT (`max(seq) + 1` for the run).
	 * Appends to one run are serialized within this process
	 * ({@link withRunAppendLock}), so the Warren server never races itself
	 * and every insert commits before the next one reads `max`. Across
	 * processes, the unique `events_run_seq_idx` turns a lost race into a
	 * no-op (`ON CONFLICT DO NOTHING`), which is retried; a Postgres insert
	 * waits on the index for the winner to commit before it gives up. Either
	 * way seq N+1 is only stored once N is visible: a `seq > k` reader never
	 * later finds a row at or below k that it missed. Callers never pass a
	 * seq.
	 *
	 * The payload is credential-scrubbed here, once, before it reaches the
	 * database (warren#8): every caller, current and future, stores the
	 * scrubbed payload, and the returned row (which callers publish to the
	 * live broker) carries it too. See {@link scrubPersistedPayload} for what
	 * is and is not redacted.
	 */
	async append(input: AppendEventInput): Promise<EventRow> {
		const payload = scrubPersistedPayload(sanitizeNulBytes(input.payload), this.envSecretPattern());
		return withRunAppendLock(input.runId, () => this.insertWithNextSeq(input, payload));
	}

	private async insertWithNextSeq(input: AppendEventInput, payload: unknown): Promise<EventRow> {
		const e = this.events;
		for (let attempt = 1; attempt <= APPEND_SEQ_ATTEMPTS; attempt += 1) {
			const [row] = await this.adapter.runReturningAll<EventRow>(
				this.db
					.insert(e)
					.values({
						runId: input.runId,
						sandboxEventSeq: sql`(SELECT coalesce(max(${sql.identifier("sandbox_event_seq")}), 0) + 1 FROM ${e} WHERE ${sql.identifier("run_id")} = ${input.runId})`,
						sourceSeq: input.sourceSeq ?? null,
						ts: input.ts,
						kind: input.kind,
						stream: input.stream ?? null,
						origin: input.origin ?? null,
						payloadJson: payload,
					})
					.onConflictDoNothing({ target: [e.runId, e.sandboxEventSeq] })
					.returning(),
			);
			if (row !== undefined) return row;
		}
		throw new Error(
			`events.append: no free seq for run ${input.runId} after ${APPEND_SEQ_ATTEMPTS} attempts`,
		);
	}

	/**
	 * Replay rows across many runs in ascending wall-clock order. Used by
	 * `GET /plan-runs/:id/events` (warren-f923) to snapshot the union of
	 * every child run's persisted history before the live broker
	 * subscriptions stream new ones. Empty `runIds` returns an empty
	 * array without a DB hit.
	 */
	async listByRunIds(runIds: readonly string[]): Promise<EventRow[]> {
		if (runIds.length === 0) return [];
		return this.adapter.pickAll(
			this.db
				.select()
				.from(this.events)
				.where(inArray(this.events.runId, runIds as string[]))
				.orderBy(asc(this.events.ts), asc(this.events.id)),
		);
	}

	async listByRun(
		runId: string,
		opts: { sinceSeq?: number; limit?: number } = {},
	): Promise<EventRow[]> {
		const where =
			opts.sinceSeq !== undefined
				? and(eq(this.events.runId, runId), gt(this.events.sandboxEventSeq, opts.sinceSeq))
				: eq(this.events.runId, runId);
		const q = this.db
			.select()
			.from(this.events)
			.where(where)
			.orderBy(asc(this.events.sandboxEventSeq));
		return this.adapter.pickAll(opts.limit ? q.limit(opts.limit) : q);
	}

	/**
	 * Last N events for a run, returned in ascending seq order (oldest-first
	 * within the window). Powers the UI's "tail buffer" — `listByRun({limit})`
	 * returns the FIRST N which is the wrong end for live tail.
	 */
	async listTail(runId: string, limit: number): Promise<EventRow[]> {
		if (limit <= 0) return [];
		const rows = await this.adapter.pickAll(
			this.db
				.select()
				.from(this.events)
				.where(eq(this.events.runId, runId))
				.orderBy(desc(this.events.sandboxEventSeq))
				.limit(limit),
		);
		return rows.reverse();
	}

	/**
	 * Does the run carry at least one event of `kind`? Powers the cancel-intent
	 * probe (warren-fe9b): the watchdog terminal-reconcile net checks for a
	 * `cancel.requested` row so a pod warren deleted itself reconciles to
	 * `cancelled` rather than `failed(sandbox_run_lost)`.
	 *
	 * `stream` (optional, warren-7f0b) narrows the match — used by the
	 * watchdog-kill witness probe so an agent-origin line that merely CARRIES
	 * the `stdin_hold_timeout` kind on the stdout stream (the provenance gate
	 * downgrades agent-claimed system lines) cannot trigger an `agent_died`
	 * reap. System-stream events only ever originate from warren-owned writers.
	 */
	async hasKind(runId: string, kind: string, stream?: EventStream): Promise<boolean> {
		const row = await this.adapter.pickOne<{ id: number }>(
			this.db
				.select({ id: this.events.id })
				.from(this.events)
				.where(
					and(
						eq(this.events.runId, runId),
						eq(this.events.kind, kind),
						...(stream !== undefined ? [eq(this.events.stream, stream)] : []),
					),
				)
				.limit(1),
		);
		return row !== undefined;
	}

	/**
	 * How many of a run's events are Warren lifecycle notices: a namespaced
	 * `<area>.<action>` kind (contains a `.`) whose origin is not `agent`
	 * (coordinator change detection, docs/design/coordinators.md). Transcript
	 * kinds (`text`, `tool_use`, `state_change`, ...) are bare words, and an
	 * agent-origin line cannot forge a notice. Events are append-only, so a
	 * newly visible notice always raises the count.
	 */
	async countNotices(runId: string): Promise<number> {
		const e = this.events;
		const row = await this.adapter.pickOne<{ n: number | string }>(
			this.db
				.select({ n: sql<number>`count(*)` })
				.from(e)
				.where(
					and(eq(e.runId, runId), like(e.kind, "%.%"), or(isNull(e.origin), ne(e.origin, "agent"))),
				),
		);
		return Number(row?.n ?? 0);
	}

	/**
	 * Highest `seq` stored for a run, or null if none: the run's current
	 * position across both authors (warren#26).
	 */
	async maxSeqForRun(runId: string): Promise<number | null> {
		return this.maxColumnForRun(runId, this.events.sandboxEventSeq);
	}

	/**
	 * Highest sandbox seq the bridge stored for a run (`source_seq`), or null
	 * if none. The bridge's resume cursor: Warren-authored rows never move it
	 * (warren#26), so a reconnect cannot skip sandbox events.
	 */
	async maxSourceSeqForRun(runId: string): Promise<number | null> {
		return this.maxColumnForRun(runId, this.events.sourceSeq);
	}

	private async maxColumnForRun(
		runId: string,
		column: typeof this.events.sandboxEventSeq | typeof this.events.sourceSeq,
	): Promise<number | null> {
		const row = await this.adapter.pickOne<{ max: number | null }>(
			this.db
				.select({ max: sql<number | null>`max(${column})` })
				.from(this.events)
				.where(eq(this.events.runId, runId)),
		);
		const raw = row?.max ?? null;
		return raw === null ? null : Number(raw);
	}

	/**
	 * Events carrying runtime usage telemetry (warren-ab18). Both
	 * recognised shapes — pi `turn_end` and claude-code `result` — ride
	 * the `kind=state_change`, `stream=system` carrier, so this is the
	 * minimal scan the read-time cost hydrator needs to reconstruct
	 * totals for a run whose bridge died before its next checkpoint.
	 *
	 * warren-5dd5 also narrows on `payload.type` IN (turn_end, result):
	 * the same carrier also carries `turn_start`, `tool_execution_*`,
	 * `message_*` and `agent_end` rows (the last embedding the whole
	 * transcript), none of which any usage shape reads. The type list is
	 * sourced from `USAGE_ENVELOPE_TYPES` so the SQL predicate and the
	 * readers cannot drift. The JSON extraction is dialect-specific —
	 * sqlite stores `payload_json` as TEXT (`json_extract`), postgres as
	 * `jsonb` (`->>`).
	 *
	 * Empty `runIds` short-circuits without a DB hit. Ordered by
	 * (runId, seq) so callers can group + aggregate in a single pass.
	 */
	async listUsageEvents(runIds: readonly string[]): Promise<EventRow[]> {
		if (runIds.length === 0) return [];
		const column = this.events.payloadJson;
		const extracted =
			this.adapter.dialect === "postgres"
				? sql<string | null>`${column} ->> 'type'`
				: sql<string | null>`json_extract(${column}, '$.type')`;
		return this.adapter.pickAll(
			this.db
				.select()
				.from(this.events)
				.where(
					and(
						inArray(this.events.runId, runIds as string[]),
						eq(this.events.kind, "state_change"),
						eq(this.events.stream, "system"),
						inArray(extracted, [...USAGE_ENVELOPE_TYPES]),
					),
				)
				.orderBy(asc(this.events.runId), asc(this.events.sandboxEventSeq)),
		);
	}

	/**
	 * One run's tool-call trace rows (`kind=tool_use` / `kind=tool_result`)
	 * in seq order. Sole consumer is the tool-calls rollup backfill
	 * (`src/runs/tool-calls-backfill.ts`, warren-7746), which re-extracts a
	 * whole run's history in one pass — per-run bounded, so no row cap. The
	 * analytics behavior view itself reads the `tool_calls` rollup
	 * (`ToolCallsRepo.listForRuns`); the retired multi-run capped variant of
	 * this scan truncated silently at 20k rows.
	 */
	async listToolEventsForRun(runId: string): Promise<EventRow[]> {
		return this.adapter.pickAll(
			this.db
				.select()
				.from(this.events)
				.where(
					and(eq(this.events.runId, runId), inArray(this.events.kind, ["tool_use", "tool_result"])),
				)
				.orderBy(asc(this.events.sandboxEventSeq)),
		);
	}

	/**
	 * Fetch `steer.sent` events for the given runs. Used by the
	 * `GET /analytics/behavior` handler to build the {@link SteeringSignals}
	 * bundle fed into `buildInsights` (warren-92ad).
	 *
	 * Ordered by (runId, seq). Empty `runIds` short-circuits without a DB hit.
	 */
	async listSteeringEventsForRuns(runIds: readonly string[]): Promise<EventRow[]> {
		if (runIds.length === 0) return [];
		return this.adapter.pickAll(
			this.db
				.select()
				.from(this.events)
				.where(
					and(
						inArray(this.events.runId, runIds as string[]),
						inArray(this.events.kind, ["steer.sent"]),
					),
				)
				.orderBy(asc(this.events.runId), asc(this.events.sandboxEventSeq)),
		);
	}

	/**
	 * Fetch the newest event per (runId, kind) pair for the given runs and
	 * kinds. Used by the `GET /analytics/runs` handler (warren-bc9c) to pull
	 * the `reap.branch_pushed` / `reap.pr_opened` timestamps that feed the
	 * delivery block — the same shape `listSteeringEventsForRuns` returns,
	 * so callers can pass rows straight into their extractors.
	 *
	 * Ordered by (runId, kind, seq). Empty `runIds` or `kinds` short-circuits
	 * without a DB hit.
	 */
	async listEventsByKindsForRuns(
		runIds: readonly string[],
		kinds: readonly string[],
	): Promise<EventRow[]> {
		if (runIds.length === 0 || kinds.length === 0) return [];
		return this.adapter.pickAll(
			this.db
				.select()
				.from(this.events)
				.where(
					and(
						inArray(this.events.runId, runIds as string[]),
						inArray(this.events.kind, kinds as string[]),
					),
				)
				.orderBy(asc(this.events.runId), asc(this.events.kind), asc(this.events.sandboxEventSeq)),
		);
	}

	/**
	 * Attempt history for one `payload_json` string key across every event of
	 * a kind (warren-55cf). Returns the total matching row count and the
	 * newest `ts`, both computed in SQL, so the healer's max-retries and
	 * cooldown gates are correct by construction: no global row window can
	 * scroll an exhausted fingerprint out of view.
	 *
	 * The JSON extraction is the one dialect-specific bit — sqlite stores
	 * `payload_json` as TEXT (`json_extract`), postgres as `jsonb` (`->>`).
	 * Both narrow on `kind` first, which `events_kind_ts_idx` covers.
	 */
	async payloadKeyHistory(
		kind: string,
		key: string,
		value: string,
	): Promise<{ count: number; lastTs: string | null }> {
		// Payloads are scrubbed on append (warren#8): match the value as it is
		// stored now, and the raw value for rows stored before that change.
		const storedValue = (
			scrubPersistedPayload(sanitizeNulBytes({ [key]: value }), this.envSecretPattern()) as Record<
				string,
				unknown
			>
		)[key];
		const column = this.events.payloadJson;
		const extracted =
			this.adapter.dialect === "postgres"
				? sql<string | null>`${column} ->> ${key}`
				: sql<string | null>`json_extract(${column}, ${`$.${key}`})`;
		const row = await this.adapter.pickOne<{ n: number | string; last: string | null }>(
			this.db
				.select({
					n: sql<number>`count(*)`,
					last: sql<string | null>`max(${this.events.ts})`,
				})
				.from(this.events)
				.where(
					and(
						eq(this.events.kind, kind),
						typeof storedValue === "string" && storedValue !== value
							? inArray(extracted, [value, storedValue])
							: eq(extracted, value),
					),
				),
		);
		return { count: Number(row?.n ?? 0), lastTs: row?.last ?? null };
	}

	/**
	 * Most-recent events of a single kind across all runs (warren-3db0).
	 * Ordered newest-first and capped so a long history never fans out into
	 * an unbounded scan. Read-only consumers (tests, ad-hoc inspection) only;
	 * gating decisions must use an aggregate such as
	 * {@link payloadKeyHistory} rather than this bounded window.
	 */
	async listByKind(kind: string, limit = 500): Promise<EventRow[]> {
		if (limit <= 0) return [];
		return this.adapter.pickAll(
			this.db
				.select()
				.from(this.events)
				.where(eq(this.events.kind, kind))
				.orderBy(desc(this.events.ts), desc(this.events.id))
				.limit(limit),
		);
	}

	async countByRun(runId: string): Promise<number> {
		const row = await this.adapter.pickOne<{ n: number | string }>(
			this.db
				.select({ n: sql<number>`count(*)` })
				.from(this.events)
				.where(eq(this.events.runId, runId)),
		);
		return Number(row?.n ?? 0);
	}
}
