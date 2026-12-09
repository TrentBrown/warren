import { describe, expect, test } from "bun:test";
import type { CoordinatorRunsView, CoordinatorWorker } from "../core/wire-coordinator.ts";
import { WarrenClient } from "./client.ts";
import { waitForCoordinatorChange } from "./coordinator-wait.ts";
import { WarrenClientError } from "./errors.ts";
import { jsonResponse, stub } from "./test-helpers.ts";

const ID = "crd_waitwaitwait";

function worker(id: string): CoordinatorWorker {
	return {
		id,
		agentName: "claude-code",
		projectId: "prj_1",
		state: "running",
		failureReason: null,
		prUrl: null,
		prState: null,
		branch: null,
		costUsd: null,
		createdAt: 1,
		startedAt: null,
		endedAt: null,
		attention: ["stalled"],
		steers: [],
	};
}

function body(cursor: string, runs: CoordinatorWorker[] = []): CoordinatorRunsView {
	return { coordinatorId: ID, runs, total: 2, needsAttention: runs.length, cursor };
}

type Reply = CoordinatorRunsView | "unreachable" | number;

/** A client answering each worker-list read with the next reply; records the cursors sent. */
function scripted(replies: Reply[]) {
	const sent: (string | null)[] = [];
	const fetch = stub(async (input) => {
		const url = new URL(String(input));
		sent.push(url.searchParams.get("changedSince"));
		const reply = replies.shift() ?? body("c1.end");
		if (reply === "unreachable") throw new TypeError("fetch failed: connection refused");
		if (typeof reply === "number") {
			return jsonResponse(reply, { error: { code: "boom", message: `status ${reply}` } });
		}
		return jsonResponse(200, reply);
	});
	const client = new WarrenClient({ config: { baseUrl: "https://w.local" }, fetch });
	return { client, sent };
}

/** A fake clock whose sleep advances time. */
function clock() {
	let t = 0;
	const sleeps: number[] = [];
	return {
		now: () => t,
		sleep: async (ms: number) => {
			sleeps.push(ms);
			t += ms;
		},
		sleeps,
	};
}

describe("waitForCoordinatorChange", () => {
	test("without a cursor the first read is a baseline; returns the first change", async () => {
		const { client, sent } = scripted([
			body("c1.base", [worker("run_a")]),
			body("c1.base"),
			body("c1.next", [worker("run_b")]),
		]);
		const c = clock();
		const result = await waitForCoordinatorChange(client, ID, {
			timeoutMs: 60_000,
			intervalMs: 5_000,
			...c,
		});
		expect(result.timedOut).toBe(false);
		expect(result.runs.map((r) => r.id)).toEqual(["run_b"]);
		expect(result.cursor).toBe("c1.next");
		expect(sent).toEqual([null, "c1.base", "c1.base"]);
		expect(c.sleeps).toEqual([5_000, 5_000]);
	});

	test("with a cursor a change already pending returns at once", async () => {
		const { client, sent } = scripted([body("c1.x", [worker("run_a")])]);
		const c = clock();
		const result = await waitForCoordinatorChange(client, ID, {
			changedSince: "c1.old",
			timeoutMs: 60_000,
			...c,
		});
		expect(result.runs.map((r) => r.id)).toEqual(["run_a"]);
		expect(sent).toEqual(["c1.old"]);
		expect(c.sleeps).toEqual([]);
	});

	test("times out with no runs, timedOut and the last cursor", async () => {
		const { client } = scripted([body("c1.a"), body("c1.a"), body("c1.a"), body("c1.a")]);
		const c = clock();
		const result = await waitForCoordinatorChange(client, ID, {
			changedSince: "c1.a",
			timeoutMs: 12_000,
			intervalMs: 5_000,
			...c,
		});
		expect(result).toEqual({
			coordinatorId: ID,
			runs: [],
			total: 2,
			needsAttention: 0,
			cursor: "c1.a",
			timedOut: true,
		});
		expect(c.sleeps).toEqual([5_000, 5_000, 2_000]);
	});

	test("retries an unreachable server and a 503, then returns the change", async () => {
		const { client } = scripted(["unreachable", 503, body("c1.b", [worker("run_a")])]);
		const c = clock();
		const result = await waitForCoordinatorChange(client, ID, {
			changedSince: "c1.a",
			timeoutMs: 60_000,
			...c,
		});
		expect(result.runs.map((r) => r.id)).toEqual(["run_a"]);
		expect(c.sleeps.length).toBe(2);
	});

	test("a window whose last read failed throws instead of reporting a quiet timeout", async () => {
		const { client } = scripted([body("c1.a"), 503, 503, 503]);
		await expect(
			waitForCoordinatorChange(client, ID, {
				changedSince: "c1.a",
				timeoutMs: 12_000,
				intervalMs: 5_000,
				...clock(),
			}),
		).rejects.toMatchObject({ status: 503 });
	});

	test("a failed read followed by a quiet one still times out cleanly", async () => {
		const { client } = scripted([503, body("c1.a"), body("c1.a")]);
		const result = await waitForCoordinatorChange(client, ID, {
			changedSince: "c1.a",
			timeoutMs: 10_000,
			intervalMs: 5_000,
			...clock(),
		});
		expect(result.timedOut).toBe(true);
	});

	test("throws a 404 at once", async () => {
		const { client } = scripted([404]);
		await expect(
			waitForCoordinatorChange(client, ID, { changedSince: "c1.a", timeoutMs: 60_000, ...clock() }),
		).rejects.toBeInstanceOf(WarrenClientError);
	});

	test("with no cursor and no successful read, the last transient error is thrown", async () => {
		const { client } = scripted([503, 503, 503]);
		await expect(
			waitForCoordinatorChange(client, ID, { timeoutMs: 6_000, intervalMs: 5_000, ...clock() }),
		).rejects.toMatchObject({ status: 503 });
	});
});
