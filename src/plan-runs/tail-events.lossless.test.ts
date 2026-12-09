/**
 * The lossless plan-run follow stream (warren#26). Rows are stored through
 * the real `EventsRepo`; each test controls what the broker publishes, in
 * which order, and whether at all.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openDatabase, type WarrenDb } from "../db/client.ts";
import { createRepos, type Repos } from "../db/repos/index.ts";
import type { EventRow } from "../db/schema.ts";
import { RunEventBroker } from "../runs/index.ts";
import { tailPlanRunEvents } from "./tail-events.ts";

/** Long enough that no watcher tick fires unless a test asks for one. */
const NO_TICK_MS = 60_000;

let db: WarrenDb;
let repos: Repos;
let broker: RunEventBroker;
let projectId = "";

beforeEach(async () => {
	db = await openDatabase({ path: ":memory:" });
	repos = createRepos(db);
	broker = new RunEventBroker();
	projectId = (
		await repos.projects.create({
			gitUrl: "https://github.com/x/seedy.git",
			localPath: "/tmp/seedy",
			defaultBranch: "main",
			hasSeeds: true,
		})
	).id;
});

afterEach(async () => {
	await db.close();
});

/** A plan run with `n` children; returns its id. Children get runs via `dispatch`. */
async function makePlanRun(n: number): Promise<string> {
	const created = await repos.planRuns.create({
		planId: "pl-lossless",
		projectId,
		agentName: "claude-code",
		children: Array.from({ length: n }, (_, i) => ({ seq: i + 1, seedId: `wa-${i + 1}` })),
	});
	return created.planRun.id;
}

/** Create a run and attach it to child `seq`; returns the run id. */
async function dispatch(planRunId: string, seq: number): Promise<string> {
	const run = await repos.runs.create({
		agentName: "claude-code",
		projectId,
		prompt: `child ${seq}`,
		renderedAgentJson: {},
		trigger: "plan-run",
	});
	await repos.planRuns.updateChild({
		planRunId,
		seq,
		patch: { runId: run.id, state: "dispatched", startedAt: new Date().toISOString() },
	});
	return run.id;
}

function append(runId: string, kind: string, sourceSeq?: number): Promise<EventRow> {
	return repos.events.append({
		runId,
		...(sourceSeq !== undefined ? { sourceSeq, origin: "warren" as const } : {}),
		ts: new Date().toISOString(),
		kind,
		stream: sourceSeq !== undefined ? "stdout" : "system",
		payload: { kind },
	});
}

const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms));

function follow(
	planRunId: string,
	watchIntervalMs = NO_TICK_MS,
): {
	readonly out: EventRow[];
	readonly done: Promise<void>;
	readonly ctrl: AbortController;
	readonly gen: AsyncGenerator<EventRow, void, void>;
} {
	const ctrl = new AbortController();
	const out: EventRow[] = [];
	const gen = tailPlanRunEvents({
		planRunId,
		repos,
		broker,
		follow: true,
		signal: ctrl.signal,
		watchIntervalMs,
	});
	const done = (async () => {
		for await (const row of gen) out.push(row);
	})();
	return { out, done, ctrl, gen };
}

async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
	const until = Date.now() + ms;
	while (!cond()) {
		if (Date.now() > until) throw new Error("timed out waiting");
		await tick();
	}
}

/** `[runId, seq]` pairs in yield order. */
const pairs = (rows: readonly EventRow[]): Array<[string, number]> =>
	rows.map((r) => [r.runId, r.sandboxEventSeq]);

describe("tailPlanRunEvents lossless follow (warren#26)", () => {
	test("each known child is subscribed before its history is read", async () => {
		const planRunId = await makePlanRun(1);
		const runId = await dispatch(planRunId, 1);
		await append(runId, "text", 1);
		const ctrl = new AbortController();
		const gen = tailPlanRunEvents({ planRunId, repos, broker, follow: true, signal: ctrl.signal });
		const first = await gen.next();
		expect(first.value?.sandboxEventSeq).toBe(1);
		expect(broker.subscriberCount(runId)).toBe(1);
		ctrl.abort();
		await gen.return(undefined);
	});

	test("out-of-order publishes yield each child's rows once, in seq order", async () => {
		const planRunId = await makePlanRun(2);
		const a = await dispatch(planRunId, 1);
		const b = await dispatch(planRunId, 2);
		await append(a, "text", 1);
		const f = follow(planRunId);
		await waitFor(() => f.out.length >= 1);
		const steer = await append(a, "steer.sent");
		const next = await append(a, "text", 2);
		const other = await append(b, "text", 1);
		broker.publish(a, next);
		broker.publish(b, other);
		broker.publish(a, steer);
		broker.publish(a, next);
		await waitFor(() => f.out.length >= 4);
		await tick(20);
		f.ctrl.abort();
		await f.done;
		expect(pairs(f.out.filter((r) => r.runId === a))).toEqual([
			[a, 1],
			[a, 2],
			[a, 3],
		]);
		expect(pairs(f.out.filter((r) => r.runId === b))).toEqual([[b, 1]]);
		expect(f.out).toHaveLength(4);
	});

	test("a child the watcher finds after it finished is replayed from the table", async () => {
		const planRunId = await makePlanRun(2);
		const a = await dispatch(planRunId, 1);
		await append(a, "text", 1);
		const f = follow(planRunId, 20);
		await waitFor(() => f.out.length >= 1);
		// Child 2 starts and finishes between watcher ticks, with no publish.
		const b = await dispatch(planRunId, 2);
		await append(b, "text", 1);
		await append(b, "reap.pr_opened");
		await waitFor(() => f.out.length >= 3);
		await tick(60);
		f.ctrl.abort();
		await f.done;
		expect(pairs(f.out)).toEqual([
			[a, 1],
			[b, 1],
			[b, 2],
		]);
	});

	test("a watcher tick delivers a row that was never published", async () => {
		const planRunId = await makePlanRun(1);
		const a = await dispatch(planRunId, 1);
		const f = follow(planRunId, 20);
		await tick();
		await append(a, "dispatch.context");
		await waitFor(() => f.out.length >= 1);
		await tick(60);
		f.ctrl.abort();
		await f.done;
		expect(pairs(f.out)).toEqual([[a, 1]]);
	});
});
