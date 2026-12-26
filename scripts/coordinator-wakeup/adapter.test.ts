import { afterEach, describe, expect, test } from "bun:test";
import { WarrenClient } from "../../src/client/client.ts";
import { jsonResponse, stub } from "../../src/client/test-helpers.ts";
import {
	ATTENTION_REASONS,
	type AttentionReason,
	type CoordinatorRunsView,
	type CoordinatorWorker,
} from "../../src/core/wire-coordinator.ts";
import { subscribe } from "./adapter.ts";

const A = "crd_aaaaaaaaaaaa";
const B = "crd_bbbbbbbbbbbb";

function worker(id: string, ...attention: AttentionReason[]): CoordinatorWorker {
	return {
		id,
		agentName: "test",
		projectId: null,
		state: attention.includes("failed")
			? "failed"
			: attention.includes("pr_ready")
				? "succeeded"
				: "running",
		failureReason: null,
		prUrl: null,
		prState: attention.includes("pr_ready") ? "open" : null,
		branch: "private worker text",
		costUsd: null,
		createdAt: 1,
		startedAt: null,
		endedAt: null,
		attention,
		steers: [],
	};
}

function view(
	coordinatorId: string,
	cursor: string,
	...runs: CoordinatorWorker[]
): CoordinatorRunsView {
	return {
		coordinatorId,
		cursor,
		runs,
		total: runs.length,
		needsAttention: runs.filter((run) => run.attention.length).length,
	};
}

type Reply = CoordinatorRunsView | number | Promise<CoordinatorRunsView>;

const controllers: AbortController[] = [];
afterEach(() => {
	for (const controller of controllers.splice(0)) controller.abort();
});

/** An offline host. Only the argument list of the idle-session prompt is public. */
function host(
	id: string,
	replies: Reply[],
	checkpoints = new Map<string, string>(),
	failOnce?: string,
) {
	const events: string[] = [];
	const prompts: unknown[][] = [];
	const reports: { workers: CoordinatorRunsView; statuses: string[] }[] = [];
	const controller = new AbortController();
	controllers.push(controller);
	function checkFailure(step: string) {
		if (failOnce !== step) return;
		failOnce = undefined;
		throw new Error("unavailable");
	}
	const client = new WarrenClient({
		config: { baseUrl: "https://offline.invalid" },
		fetch: stub(async (input, init) => {
			const url = new URL(String(input));
			expect(init?.method ?? "GET").toBe("GET");
			expect(url.pathname).toBe(`/coordinators/${id}/runs`);
			events.push(url.searchParams.get("changedSince") ?? "full");
			const reply = await replies.shift();
			if (reply === undefined) throw new Error("Unexpected read");
			if (typeof reply === "number") return jsonResponse(reply, { error: { message: "offline" } });
			return jsonResponse(200, reply);
		}),
	});
	const session = {
		client,
		coordinatorId: id,
		signal: controller.signal,
		timeoutMs: 0, // One immediate SDK read, no wall clock sleep.
		checkpoints,
		async prompt(...args: unknown[]) {
			checkFailure("prompt");
			events.push("prompt");
			prompts.push(args);
		},
		async readGovernedStatuses() {
			checkFailure("readGovernedStatuses");
			return ["one", "two"].map((workflow) => {
				events.push(`status ${workflow}`);
				return workflow === "one" ? "parked" : "running";
			});
		},
		async report(workers: CoordinatorRunsView, statuses: string[]) {
			checkFailure("report");
			events.push("report");
			reports.push({ workers, statuses });
		},
	};
	const poll = subscribe({ ...session, enabled: true });
	if (!poll) throw new Error("Expected an enabled subscription");
	return { session, controller, events, prompts, reports, poll, checkpoints };
}

describe("subscribe", () => {
	test("requires opt-in and suppresses delivery when stopped during a read", async () => {
		const h = host(A, [view(A, "c1.first", worker("a", "failed"))]);
		expect(subscribe(h.session)).toBeUndefined();
		expect(subscribe({ ...h.session, enabled: false })).toBeUndefined();
		expect(h.events).toEqual([]);
		const pending = h.poll();
		await Promise.resolve();
		h.controller.abort();
		await expect(pending).rejects.toThrow();
		await expect(h.poll()).rejects.toThrow();
		expect(h.events).toEqual(["full"]);
		expect(h.checkpoints.size).toBe(0);
	});

	test("delivers a pending change to an idle host without a second poll", async () => {
		const reply = Promise.withResolvers<CoordinatorRunsView>();
		const change = view(A, "c1.change", worker("a", "stalled"));
		const h = host(A, [reply.promise, change], new Map([[A, "c1.old"]]));
		const waiting = h.poll();
		await Promise.resolve();
		expect(h.events).toEqual(["c1.old"]);
		reply.resolve(change);
		await waiting;
		expect(h.prompts).toEqual([[]]);
		expect(h.reports[0]?.workers).toEqual(change);
	});

	for (const reason of ATTENTION_REASONS) {
		test(`prompts an idle coordinator for ${reason} and refreshes before reporting`, async () => {
			const change = view(A, "c1.changed", worker("a", reason));
			const current = view(A, "c1.fresh", worker("a"), worker("b", "question"));
			const h = host(A, [view(A, "c1.base"), change, current]);
			await h.poll();
			expect(h.prompts).toEqual([]);
			await h.poll();
			expect(h.events).toEqual([
				"full",
				"c1.base",
				"prompt",
				"full",
				"status one",
				"status two",
				"report",
			]);
			expect(h.prompts).toEqual([[]]);
			expect(h.reports).toEqual([{ workers: current, statuses: ["parked", "running"] }]);
			expect(h.checkpoints.get(A)).toBe("c1.fresh");
		});
	}

	test("coalesces simultaneous polls and a cold-start batch, then ignores replay and timeout", async () => {
		const batch = view(A, "c1.batch", worker("a", "stalled", "question"), worker("b", "failed"));
		const h = host(A, [batch, batch, batch, view(A, "c1.batch")]);
		await Promise.all([h.poll(), h.poll()]);
		await h.poll();
		await h.poll();
		expect(h.prompts).toEqual([[]]);
		expect(h.reports).toHaveLength(1);
		expect(h.events.slice(-2)).toEqual(["c1.batch", "c1.batch"]);
	});

	test("advances quiet cursors without signaling routine progress", async () => {
		const h = host(A, [
			view(A, "c1.a", worker("a")),
			view(A, "c1.b", worker("b")),
			view(A, "c1.b"),
		]);
		await h.poll();
		await h.poll();
		await h.poll();
		expect(h.events).toEqual(["full", "c1.a", "c1.b"]);
	});

	test("refuses competing owners until an aborted wait settles, then allows handoff", async () => {
		const reply = Promise.withResolvers<CoordinatorRunsView>();
		const saved = new Map([[A, "c1.old"]]);
		const change = view(A, "c1.new", worker("a", "question"));
		const first = host(A, [reply.promise], saved);
		const waiting = first.poll();
		await Promise.resolve();
		expect(first.events).toEqual(["c1.old"]);
		expect(() => host(A, [], saved)).toThrow("already subscribed");
		first.controller.abort();
		expect(() => host(A, [], saved)).toThrow("already subscribed");
		reply.resolve(change);
		await expect(waiting).rejects.toThrow();
		expect(first.prompts).toEqual([]);
		const next = host(A, [change, change], saved);
		await expect(first.poll()).rejects.toThrow();
		expect(() => host(A, [], saved)).toThrow("already subscribed");
		await next.poll();
		expect(next.events[0]).toBe("c1.old");
		expect(next.prompts).toEqual([[]]);
	});

	test("restores separate cursors and catches another open question after restart", async () => {
		const first = view(A, "c1.one", worker("a", "question"));
		const h = host(A, [first, first]);
		const other = host(B, [view(B, "c1.other")], h.checkpoints);
		await Promise.all([h.poll(), other.poll()]);

		h.controller.abort();
		other.controller.abort();
		const saved = new Map(h.checkpoints);
		const second = view(A, "c1.two", worker("a", "question"));
		const resumed = host(A, [second, second], saved);
		const quiet = host(B, [view(B, "c1.other")], saved);
		await Promise.all([resumed.poll(), quiet.poll()]);
		expect(resumed.events[0]).toBe("c1.one");
		expect(resumed.prompts).toEqual([[]]);
		expect(quiet.events).toEqual(["c1.other"]);
		expect(saved.get(A)).toBe("c1.two");
		expect(saved.get(B)).toBe("c1.other");
	});

	test("rejects a different coordinator on both wait and refresh", async () => {
		const wrong = view(B, "c1.b", worker("b", "question"));
		const h = host(
			A,
			[wrong, view(A, "c1.a", worker("a", "failed")), wrong],
			new Map([[A, "c1.before"]]),
		);
		await expect(h.poll()).rejects.toThrow("Unexpected coordinator");
		expect(h.prompts).toEqual([]);
		await expect(h.poll()).rejects.toThrow("Unexpected coordinator");
		expect(h.reports).toEqual([]);
		expect(h.checkpoints.get(A)).toBe("c1.before");
	});

	for (const step of ["prompt", "readGovernedStatuses", "report"] as const) {
		test(`retains pending attention after a failed ${step}`, async () => {
			const change = view(A, "c1.new", worker("a", "question"));
			const h = host(A, [change, change, change, change], new Map([[A, "c1.old"]]), step);
			await expect(h.poll()).rejects.toThrow("unavailable");
			expect(h.reports).toEqual([]);
			expect(h.checkpoints.get(A)).toBe("c1.old");
			await h.poll();
			expect(h.reports).toHaveLength(1);
			expect(h.checkpoints.get(A)).toBe("c1.new");
		});
	}

	test("propagates a rejected cursor and failed full read without acknowledging", async () => {
		const change = view(A, "c1.new", worker("a", "failed"));
		const h = host(A, [400, change, 503], new Map([[A, "c1.old"]]));
		await expect(h.poll()).rejects.toThrow();
		await expect(h.poll()).rejects.toThrow();
		expect(h.events).toEqual(["c1.old", "c1.old", "prompt", "full"]);
		expect(h.checkpoints.get(A)).toBe("c1.old");
	});
});
