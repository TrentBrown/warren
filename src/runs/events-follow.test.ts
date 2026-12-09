/**
 * The lossless run follow stream (warren#26). Each test stores rows through
 * the real `EventsRepo` (so `seq` is assigned as in production) and controls
 * what the broker publishes, in which order, and whether at all.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openDatabase, type WarrenDb } from "../db/client.ts";
import { createRepos, type Repos } from "../db/repos/index.ts";
import type { EventRow } from "../db/schema.ts";
import { RunEventBroker, type TailRunEventsInput, tailRunEvents } from "./events.ts";

/** Long enough that an idle poll never fires inside a test that does not want one. */
const NO_IDLE_POLL_MS = 60_000;

let db: WarrenDb;
let repos: Repos;
let broker: RunEventBroker;
let runId: string;

beforeEach(async () => {
	db = await openDatabase({ path: ":memory:" });
	repos = createRepos(db);
	broker = new RunEventBroker();
	await repos.agents.upsert({ name: "refactor-bot", renderedJson: {} });
	const project = await repos.projects.create({
		gitUrl: "https://github.com/x/y.git",
		localPath: "/data/projects/x/y",
		defaultBranch: "main",
	});
	const run = await repos.runs.create({
		agentName: "refactor-bot",
		projectId: project.id,
		renderedAgentJson: {},
		prompt: "x",
		trigger: "manual",
	});
	runId = run.id;
});

afterEach(async () => {
	await db.close();
});

/** A sandbox (bridge) row. */
function sandbox(sourceSeq: number): Promise<EventRow> {
	return repos.events.append({
		runId,
		sourceSeq,
		origin: "warren",
		ts: new Date().toISOString(),
		kind: "text",
		stream: "stdout",
		payload: { sourceSeq },
	});
}

/** A Warren-authored row (a steer stamp). */
function warren(note: string): Promise<EventRow> {
	return repos.events.append({
		runId,
		ts: new Date().toISOString(),
		kind: "steer.sent",
		stream: "system",
		payload: { note },
	});
}

const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Start a follow and collect what it yields until it ends. */
function follow(overrides: Partial<TailRunEventsInput> = {}): {
	readonly out: EventRow[];
	readonly done: Promise<void>;
	readonly ctrl: AbortController;
} {
	const ctrl = new AbortController();
	const out: EventRow[] = [];
	const done = (async () => {
		for await (const row of tailRunEvents({
			runId,
			repos,
			broker,
			follow: true,
			signal: ctrl.signal,
			idlePollMs: NO_IDLE_POLL_MS,
			...overrides,
		})) {
			out.push(row);
		}
	})();
	return { out, done, ctrl };
}

async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
	const until = Date.now() + ms;
	while (!cond()) {
		if (Date.now() > until) throw new Error("timed out waiting");
		await tick();
	}
}

const seqs = (rows: readonly EventRow[]): number[] => rows.map((r) => r.sandboxEventSeq);

describe("tailRunEvents follow (warren#26)", () => {
	test("out-of-order publishes from two authors yield every row once, in seq order", async () => {
		await sandbox(1);
		const f = follow();
		await tick();
		const steer = await warren("a");
		const next = await sandbox(2);
		// The bridge publishes first; the steer's publish arrives late.
		broker.publish(runId, next);
		broker.publish(runId, steer);
		await waitFor(() => f.out.length >= 3);
		f.ctrl.abort();
		await f.done;
		expect(seqs(f.out)).toEqual([1, 2, 3]);
		expect(f.out.map((r) => r.kind)).toEqual(["text", "steer.sent", "text"]);
	});

	test("a duplicate publish is yielded once", async () => {
		const f = follow();
		await tick();
		const row = await sandbox(1);
		broker.publish(runId, row);
		broker.publish(runId, row);
		const later = await sandbox(2);
		broker.publish(runId, later);
		await waitFor(() => f.out.length >= 2);
		await tick(20);
		f.ctrl.abort();
		await f.done;
		expect(seqs(f.out)).toEqual([1, 2]);
	});

	test("an unpublished row is filled in when a later row is published", async () => {
		const f = follow();
		await tick();
		await warren("never published");
		await sandbox(1);
		const published = await sandbox(2);
		broker.publish(runId, published);
		await waitFor(() => f.out.length >= 3);
		f.ctrl.abort();
		await f.done;
		expect(seqs(f.out)).toEqual([1, 2, 3]);
	});

	test("the idle poll delivers an unpublished row while the run stays active", async () => {
		const f = follow({ idlePollMs: 20 });
		await tick();
		await warren("never published");
		await waitFor(() => f.out.length >= 1);
		// A later publish of the same row is a duplicate.
		const first = f.out[0];
		if (first !== undefined) broker.publish(runId, first);
		await tick(50);
		f.ctrl.abort();
		await f.done;
		expect(seqs(f.out)).toEqual([1]);
	});

	test("a broker close drains rows stored after the last publish", async () => {
		const f = follow();
		await tick();
		const row = await sandbox(1);
		broker.publish(runId, row);
		await warren("stored, never published");
		broker.close(runId);
		await f.done;
		expect(seqs(f.out)).toEqual([1, 2]);
	});

	test("the terminal backstop drains rows stored after the last publish", async () => {
		let terminal = false;
		const f = follow({ terminal: { isTerminal: async () => terminal, pollMs: 10 } });
		await tick();
		await sandbox(1);
		await warren("final notice");
		terminal = true;
		await f.done;
		expect(seqs(f.out)).toEqual([1, 2]);
	});

	test("a caller abort ends the follow without a drain", async () => {
		const f = follow();
		await tick();
		await warren("stored after the follower left");
		f.ctrl.abort();
		await f.done;
		expect(f.out).toEqual([]);
	});

	test("history and gap reads page in chunks of at most snapshotLimit", async () => {
		for (let i = 1; i <= 7; i += 1) await sandbox(i);
		const limits: Array<number | undefined> = [];
		const listByRun = repos.events.listByRun.bind(repos.events);
		repos.events.listByRun = (id, opts) => {
			limits.push(opts?.limit);
			return listByRun(id, opts);
		};
		const f = follow({ snapshotLimit: 3, sinceSeq: 1 });
		await waitFor(() => f.out.length >= 6);
		for (let i = 8; i <= 14; i += 1) await warren(`gap ${i}`);
		broker.publish(runId, (await listByRun(runId, { sinceSeq: 13 }))[0] as EventRow);
		await waitFor(() => f.out.length >= 13);
		broker.close(runId);
		await f.done;
		expect(seqs(f.out)).toEqual(Array.from({ length: 13 }, (_, i) => i + 2));
		expect(limits.length).toBeGreaterThan(4);
		expect(limits.every((l) => l === 3)).toBe(true);
	});

	test("concurrent authors with mixed, reordered and missing publishes lose nothing", async () => {
		const f = follow({ idlePollMs: 15 });
		await tick();
		const author = async (name: string, n: number, publish: (i: number) => boolean) => {
			for (let i = 0; i < n; i += 1) {
				const row = name === "sandbox" ? await sandbox(i + 1) : await warren(`${name} ${i}`);
				if (publish(i)) setTimeout(() => broker.publish(runId, row), (i * 7) % 11);
			}
		};
		await Promise.all([
			author("sandbox", 30, () => true),
			author("steer", 10, (i) => i % 2 === 0),
			author("stamp", 10, () => false),
		]);
		await waitFor(() => f.out.length >= 50);
		await tick(40);
		broker.close(runId);
		await f.done;
		expect(seqs(f.out)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
	});
});
