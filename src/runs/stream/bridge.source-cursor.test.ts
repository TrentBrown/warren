/**
 * The bridge's sandbox resume cursor (warren#26).
 *
 * Warren-authored rows (steer, stamps, watchdog notices) share the run's `seq`
 * sequence but leave `source_seq` NULL. A restarted bridge must resume the
 * sandbox stream from the highest sandbox seq it stored, never from the run's
 * `seq`, or a Warren row stored mid-run would make it skip sandbox events.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openDatabase, type WarrenDb } from "../../db/client.ts";
import { createRepos, type Repos } from "../../db/repos/index.ts";
import type {
	NormalizedEvent,
	RunHandle,
	RunStatus,
	RuntimeProvider,
	StreamOpts,
} from "../../runtime/contract.ts";
import { RunEventBroker } from "../events.ts";
import { bridgeRunStream } from "./bridge.ts";
import { seedBridgeRun } from "./test-helpers.ts";

const SANDBOX_ID = "bur_aaaaaaaaaaaa";

function nevt(seq: number): NormalizedEvent {
	return {
		seq,
		ts: new Date(2026, 11, 8, 12, 0, seq).toISOString(),
		kind: "text",
		stream: "stdout",
		origin: "warren",
		payload: { seq },
	};
}

function runningStatus(): RunStatus {
	return { phase: "running", exitCode: null, lastEventSeq: 0, lastEventTs: null, exists: true };
}

/**
 * A provider whose stream replays every sandbox event in `events` (ignoring
 * the cursor, like a source that cannot resume), and records the `sinceSeq`
 * the bridge asked for.
 */
function replayingProvider(events: NormalizedEvent[]): {
	provider: RuntimeProvider;
	cursors: Array<number | undefined>;
} {
	const cursors: Array<number | undefined> = [];
	const provider = {
		streamEvents: (_handle: RunHandle, opts?: StreamOpts) => {
			cursors.push(opts?.sinceSeq);
			return (async function* () {
				for (const e of events) yield e;
			})();
		},
		status: async () => runningStatus(),
		cancel: async () => {},
	} as unknown as RuntimeProvider;
	return { provider, cursors };
}

describe("bridgeRunStream — sandbox resume cursor (warren#26)", () => {
	let db: WarrenDb;
	let repos: Repos;
	let runId: string;
	let sandboxRunId: string;

	beforeEach(async () => {
		db = await openDatabase({ path: ":memory:" });
		repos = createRepos(db);
		({ runId, sandboxRunId } = await seedBridgeRun(repos));
	});

	afterEach(async () => {
		await db.close();
	});

	async function bridgeOnce(provider: RuntimeProvider) {
		return bridgeRunStream({
			runId,
			sandboxRunId,
			repos,
			broker: new RunEventBroker(),
			sandboxId: SANDBOX_ID,
			runtimeProvider: provider,
		});
	}

	test("a Warren row stored mid-run does not make a restarted bridge skip sandbox events", async () => {
		// First bridge pass stores sandbox events 1 and 2.
		const first = replayingProvider([nevt(1), nevt(2)]);
		expect((await bridgeOnce(first.provider)).written).toBe(2);
		// A Warren writer (a steer) appends while the bridge is down.
		await repos.events.append({
			runId,
			ts: new Date().toISOString(),
			kind: "steer.sent",
			stream: "system",
			payload: { body: "look at the failing test" },
		});

		// The restarted bridge sees the sandbox's full history again.
		const second = replayingProvider([nevt(1), nevt(2), nevt(3), nevt(4)]);
		const result = await bridgeOnce(second.provider);

		expect(second.cursors).toEqual([2]);
		expect(result.skipped).toBe(2);
		expect(result.written).toBe(2);
		const rows = await repos.events.listByRun(runId);
		expect(rows.map((r) => [r.sandboxEventSeq, r.sourceSeq, r.kind])).toEqual([
			[1, 1, "text"],
			[2, 2, "text"],
			[3, null, "steer.sent"],
			[4, 3, "text"],
			[5, 4, "text"],
		]);
	});

	test("a run with only Warren rows resumes the sandbox stream from the start", async () => {
		await repos.events.append({
			runId,
			ts: new Date().toISOString(),
			kind: "dispatch.context",
			stream: "system",
			payload: {},
		});
		const { provider, cursors } = replayingProvider([nevt(1), nevt(2)]);
		const result = await bridgeOnce(provider);

		expect(cursors).toEqual([0]);
		expect(result.written).toBe(2);
		const rows = await repos.events.listByRun(runId);
		expect(rows.map((r) => r.sourceSeq)).toEqual([null, 1, 2]);
	});
});
