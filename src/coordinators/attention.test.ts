/**
 * Coordinator attention (warren#27, docs/design/coordinators.md, "Attention
 * and waiting") through `listCoordinatorWorkers` against a real database
 * (SQLite always, Postgres when the env-gated substrate is on): the four
 * reasons, the stall rule on the watchdog's heartbeat, and the change
 * cursor's coverage of attention, open questions and lifecycle notices.
 */

import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { SqliteDrizzleDb } from "../db/client.ts";
import { DrizzleAdapter } from "../db/repos/drizzle-adapter.ts";
import { createRepos, type Repos } from "../db/repos/index.ts";
import type { runs } from "../db/schema.ts";
import { isPostgresTestEnabled, withDb } from "../db/testing.ts";
import type { StallThresholdResolver } from "./attention.ts";
import { createCoordinator, listCoordinatorWorkers } from "./service.ts";

const PROJECT = "prj_attention001";
const OTHER = "prj_attention002";
const T0 = Date.parse("2026-12-07T10:00:00.000Z");
const MIN = 60_000;

type Db = Awaited<ReturnType<typeof withDb>>["db"];

interface Fixture {
	readonly repos: Repos;
	readonly db: Db;
	readonly coordinatorId: string;
	/** The read clock; tests move it. */
	readonly clock: { now: number };
	list(
		changedSince?: string | null,
		stallThreshold?: StallThresholdResolver,
	): ReturnType<typeof listCoordinatorWorkers>;
	close(): Promise<void>;
}

async function setup(dialect: "sqlite" | "postgres"): Promise<Fixture> {
	const handle = await withDb({ dialect });
	const repos = createRepos(handle.db);
	for (const id of [PROJECT, OTHER]) {
		await repos.projects.create({
			id,
			gitUrl: `https://github.com/acme/${id}.git`,
			localPath: `/tmp/${id}`,
			defaultBranch: "main",
		});
	}
	const clock = { now: T0 };
	const base = {
		coordinators: repos.coordinators,
		events: repos.events,
		questions: repos.questions,
		steers: repos.steers,
	};
	const { id: coordinatorId } = await createCoordinator(base, null, "operator");
	return {
		repos,
		db: handle.db,
		coordinatorId,
		clock,
		list: (changedSince = null, stallThreshold) =>
			listCoordinatorWorkers(
				{
					...base,
					now: () => new Date(clock.now),
					...(stallThreshold !== undefined ? { stallThreshold } : {}),
				},
				coordinatorId,
				changedSince,
			),
		close: () => handle.close(),
	};
}

async function patchRun(db: Db, id: string, set: Partial<typeof runs.$inferInsert>) {
	const adapter = DrizzleAdapter.for(db);
	const t = adapter.schema.runs;
	await adapter.runWrite(
		(adapter.drizzle as SqliteDrizzleDb).update(t).set(set).where(eq(t.id, id)),
	);
}

/** A tagged worker in `state`; running ones started at T0. */
async function worker(
	f: Fixture,
	set: Partial<typeof runs.$inferInsert> = {},
	opts: { tagged?: boolean; projectId?: string } = {},
): Promise<string> {
	const row = await f.repos.runs.create({
		agentName: "claude-code",
		projectId: opts.projectId ?? PROJECT,
		prompt: "p",
		renderedAgentJson: {},
		trigger: "cli",
		coordinatorId: opts.tagged === false ? null : f.coordinatorId,
		now: new Date(T0),
	});
	await patchRun(f.db, row.id, { state: "running", startedAt: new Date(T0).toISOString(), ...set });
	return row.id;
}

let seq = 0;
async function event(
	f: Fixture,
	runId: string,
	kind: string,
	atMs: number,
	origin: string | null = null,
): Promise<void> {
	seq += 1;
	await f.repos.events.append({
		runId,
		sandboxEventSeq: seq,
		ts: new Date(atMs).toISOString(),
		kind,
		stream: kind.includes(".") ? "system" : "stdout",
		origin,
		payload: {},
	});
}

let questionNo = 0;
async function ask(f: Fixture, runId: string | null): Promise<string> {
	questionNo += 1;
	const id = `qst_attn${String(questionNo).padStart(8, "0")}`;
	const at = new Date(T0).toISOString();
	await f.repos.questions.insertIfAbsent({
		id,
		externalKey: `attn-${id}`,
		projectId: PROJECT,
		runId,
		title: "Pick one",
		body: "Body",
		options: [{ id: "a", label: "A" }],
		recommendedOptionId: null,
		labels: [],
		links: [],
		state: "open",
		answer: null,
		withdrawal: null,
		createdAt: at,
		updatedAt: at,
	});
	return id;
}

async function answer(f: Fixture, questionId: string): Promise<void> {
	const at = new Date(T0).toISOString();
	await f.repos.questions.transitionFromOpen(questionId, {
		state: "answered",
		at,
		answer: { optionId: "a", note: null, labels: [], revision: 1, answeredAt: at },
	});
}

async function withdraw(f: Fixture, questionId: string): Promise<void> {
	const at = new Date(T0).toISOString();
	await f.repos.questions.transitionFromOpen(questionId, {
		state: "withdrawn",
		at,
		withdrawal: { by: "controller", note: null, at },
	});
}

function attentionOf(
	body: Awaited<ReturnType<Fixture["list"]>>,
): Record<string, readonly string[]> {
	return Object.fromEntries(body.runs.map((r) => [r.id, r.attention]));
}

function suite(dialect: "sqlite" | "postgres"): void {
	describe(`coordinator attention reasons (${dialect})`, () => {
		test("marks question, failed and pr_ready, in order, and counts needsAttention", async () => {
			const f = await setup(dialect);
			try {
				const asked = await worker(f);
				const answered = await worker(f);
				const withdrawn = await worker(f);
				const failed = await worker(f, { state: "failed", failureReason: "timed_out" });
				const failedAsked = await worker(f, { state: "failed", failureReason: "crashed" });
				const prOpen = await worker(f, { state: "succeeded", prState: "open", prUrl: "u1" });
				const merged = await worker(f, { state: "succeeded", prState: "merged", prUrl: "u2" });
				const closed = await worker(f, {
					state: "succeeded",
					prState: "closed_unmerged",
					prUrl: "u3",
				});
				const runningPr = await worker(f, { prState: "open", prUrl: "u4" });
				const cancelled = await worker(f, { state: "cancelled" });
				const untagged = await worker(f, {}, { tagged: false });
				await ask(f, asked);
				await answer(f, await ask(f, answered));
				await withdraw(f, await ask(f, withdrawn));
				await ask(f, failedAsked);
				await ask(f, untagged);
				await ask(f, null);

				const body = await f.list();
				expect(attentionOf(body)).toEqual({
					[asked]: ["question"],
					[answered]: [],
					[withdrawn]: [],
					[failed]: ["failed"],
					[failedAsked]: ["question", "failed"],
					[prOpen]: ["pr_ready"],
					[merged]: [],
					[closed]: [],
					[runningPr]: [],
					[cancelled]: [],
				});
				expect(body.total).toBe(10);
				expect(body.needsAttention).toBe(4);

				await patchRun(f.db, merged, { state: "failed", failureReason: "crashed" });
				const changed = await f.list(body.cursor);
				expect(changed.runs.map((r) => r.id)).toEqual([merged]);
				expect(changed.needsAttention).toBe(1);
			} finally {
				await f.close();
			}
		});
	});

	describe(`coordinator stall mark (${dialect})`, () => {
		test("a running worker stalls exactly at the threshold after its newest event", async () => {
			const f = await setup(dialect);
			try {
				const id = await worker(f);
				await event(f, id, "text", T0 + 5 * MIN);
				f.clock.now = T0 + 25 * MIN - 1_000;
				expect(attentionOf(await f.list())[id]).toEqual([]);
				f.clock.now = T0 + 25 * MIN;
				expect(attentionOf(await f.list())[id]).toEqual(["stalled"]);
				const row = await f.repos.runs.get(id);
				expect(row?.state).toBe("running");
			} finally {
				await f.close();
			}
		});

		test("startedAt anchors a running worker and createdAt a queued one", async () => {
			const f = await setup(dialect);
			try {
				const running = await worker(f, { startedAt: new Date(T0 + 2 * MIN).toISOString() });
				const queued = await worker(f, { state: "queued", startedAt: null });
				f.clock.now = T0 + 20 * MIN;
				expect(attentionOf(await f.list())).toEqual({ [running]: [], [queued]: ["stalled"] });
				f.clock.now = T0 + 22 * MIN;
				expect(attentionOf(await f.list())[running]).toEqual(["stalled"]);
			} finally {
				await f.close();
			}
		});

		test("a transcript, a lifecycle and an agent-origin event each reset the clock", async () => {
			const f = await setup(dialect);
			try {
				const id = await worker(f);
				f.clock.now = T0 + 20 * MIN;
				expect(attentionOf(await f.list())[id]).toEqual(["stalled"]);
				const cases: [string, string | null][] = [
					["tool_use", null],
					["steer.sent", null],
					["steer.sent", "agent"],
				];
				for (const [kind, origin] of cases) {
					await event(f, id, kind, f.clock.now, origin);
					expect(attentionOf(await f.list())[id]).toEqual([]);
					f.clock.now += 20 * MIN;
					expect(attentionOf(await f.list())[id]).toEqual(["stalled"]);
				}
			} finally {
				await f.close();
			}
		});

		test("finished workers past the threshold are not stalled", async () => {
			const f = await setup(dialect);
			try {
				const ok = await worker(f, { state: "succeeded" });
				const failed = await worker(f, { state: "failed", failureReason: "crashed" });
				const cancelled = await worker(f, { state: "cancelled" });
				f.clock.now = T0 + 120 * MIN;
				expect(attentionOf(await f.list())).toEqual({
					[ok]: [],
					[failed]: ["failed"],
					[cancelled]: [],
				});
			} finally {
				await f.close();
			}
		});

		test("each worker uses its project's threshold, the default otherwise", async () => {
			const f = await setup(dialect);
			try {
				const fast = await worker(f, {}, { projectId: OTHER });
				const normal = await worker(f);
				const asked: (string | null)[] = [];
				const threshold: StallThresholdResolver = async (projectId) => {
					asked.push(projectId);
					return projectId === OTHER ? 5 * MIN : 20 * MIN;
				};
				f.clock.now = T0 + 5 * MIN;
				expect(attentionOf(await f.list(null, threshold))).toEqual({
					[fast]: ["stalled"],
					[normal]: [],
				});
				// One threshold read per project per list.
				expect(asked.sort()).toEqual([PROJECT, OTHER].sort());
				f.clock.now = T0 + 20 * MIN;
				expect(attentionOf(await f.list())).toEqual({
					[fast]: ["stalled"],
					[normal]: ["stalled"],
				});
			} finally {
				await f.close();
			}
		});
	});

	describe(`coordinator change cursor with attention (${dialect})`, () => {
		test("lists a worker on a stall crossing, question changes and lifecycle notices", async () => {
			const f = await setup(dialect);
			try {
				const id = await worker(f);
				let cursor = (await f.list()).cursor;
				const listed = async () => {
					const body = await f.list(cursor);
					cursor = body.cursor;
					return body.runs.map((r) => r.id);
				};
				expect(await listed()).toEqual([]);

				f.clock.now = T0 + 20 * MIN;
				expect(await listed()).toEqual([id]);

				const first = await ask(f, id);
				expect(await listed()).toEqual([id]);
				await ask(f, id);
				expect(await listed()).toEqual([id]);
				await answer(f, first);
				expect(await listed()).toEqual([id]);

				await event(f, id, "steer.sent", f.clock.now);
				expect(await listed()).toEqual([id]);
				f.clock.now += MIN;
				expect(await listed()).toEqual([]);

				for (const kind of ["text", "tool_use", "state_change"]) {
					await event(f, id, kind, f.clock.now);
					expect(await listed()).toEqual([]);
				}
				await event(f, id, "steer.sent", f.clock.now, "agent");
				expect(await listed()).toEqual([]);
			} finally {
				await f.close();
			}
		});

		test("a steer alone wakes a busy worker; transcript and agent-origin events do not", async () => {
			const f = await setup(dialect);
			try {
				const id = await worker(f);
				f.clock.now = T0 + MIN;
				await event(f, id, "tool_use", f.clock.now);
				let cursor = (await f.list()).cursor;
				const listed = async () => {
					const body = await f.list(cursor);
					cursor = body.cursor;
					return body.runs.map((r) => ({ id: r.id, attention: r.attention }));
				};
				// Nothing about attention changes below: the worker stays busy and unstalled.
				await event(f, id, "text", f.clock.now);
				await event(f, id, "steer.sent", f.clock.now, "agent");
				expect(await listed()).toEqual([]);
				await event(f, id, "steer.sent", f.clock.now);
				expect(await listed()).toEqual([{ id, attention: [] }]);
				await event(f, id, "cancel.requested", f.clock.now);
				expect(await listed()).toEqual([{ id, attention: [] }]);
				expect(await f.repos.events.countNotices(id)).toBe(2);
			} finally {
				await f.close();
			}
		});
	});
}

suite("sqlite");
if (isPostgresTestEnabled()) suite("postgres");
