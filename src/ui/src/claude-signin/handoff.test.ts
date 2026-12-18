import { describe, expect, test } from "bun:test";
import { advance, type Demo, freshDemo, simulateLauncher } from "./handoff.ts";

const waiting = freshDemo(1);
const launched = advance(waiting, { kind: "sign-in" }, 100);
const success = {
	kind: "reply",
	reply: simulateLauncher(launched.binding, "included"),
} as const;
const ready = advance(launched, success, 200);
const tick = { kind: "tick" } as const;

function expectClosed(state: Demo, reason: string) {
	expect(state.phase).toEqual({ kind: "closed", reason });
	expect(advance(state, success, 100_000)).toBe(state);
	expect(advance(state, { kind: "sign-in" }, 100_000)).toBe(state);
}

describe("advance", () => {
	test("rejects an early success replayed after sign-in even for the same target", () => {
		const early = { kind: "reply", reply: simulateLauncher(waiting.binding, "included") } as const;
		const unchanged = advance(waiting, early, 50);
		expect(unchanged).toBe(waiting);
		const active = advance(unchanged, { kind: "sign-in" }, 100);
		expect(advance(active, early, 200)).toBe(active);
		expect(advance(active, success, 201)).toBe(active);
		const fresh = simulateLauncher(active.binding, "included");
		expect(advance(active, { kind: "reply", reply: fresh }, 202).phase.kind).toBe("ready");
	});

	test("requires an explicit handoff and reduces evidence to one bound result", () => {
		expect(waiting.phase.kind).toBe("waiting");
		expect(advance(waiting, success, 50)).toBe(waiting);
		expect(launched.phase).toEqual({ kind: "launcher", deadline: 60_100 });
		expect(advance(launched, { kind: "sign-in" }, 199)).toBe(launched);
		expect(success.reply).toEqual({ binding: launched.binding, result: "ready" });
		expect(ready.phase).toEqual({ kind: "ready", deadline: 30_200 });
		expect(advance(ready, success, 500)).toBe(ready);
	});

	for (const change of [{ run: "other" }, { pod: "other" }, { uid: "replacement" }]) {
		const changed = { ...launched.binding, ...change };
		test(`rejects a wrong ${Object.keys(change)[0]} on reply and detects replacement across phases`, () => {
			const reply = simulateLauncher(changed, "included");
			expectClosed(advance(launched, { kind: "reply", reply }, 150), "target");
			expectClosed(advance(waiting, { kind: "sign-in" }, 50, changed), "target");
			expectClosed(advance(launched, success, 150, changed), "target");
			expectClosed(advance(ready, tick, 250, changed), "target");
		});
	}

	test("fails closed on missing, ambiguous, paid or unknown evidence without reflecting it", () => {
		for (const evidence of ["missing", "ambiguous", "paid", undefined, { detail: "untrusted" }]) {
			const reply = simulateLauncher(launched.binding, evidence);
			expect(reply).toEqual({ binding: launched.binding, result: "subscription" });
			expectClosed(advance(launched, { kind: "reply", reply }, 150), "subscription");
		}
		const reply = simulateLauncher(launched.binding, "expired");
		expectClosed(advance(launched, { kind: "reply", reply }, 150), "expired");
	});

	test("checks exact deadlines on ticks and delayed actions", () => {
		expect(advance(launched, success, 60_099).phase.kind).toBe("ready");
		expect(advance(ready, tick, 30_199)).toBe(ready);
		for (const action of [tick, success]) {
			expectClosed(advance(launched, action, 60_100), "timeout");
			expectClosed(advance(ready, action, 30_200), "expired");
		}
		expectClosed(advance(launched, success, 80_000), "timeout");
	});

	test("cancels before and during handoff and rejects a prior attempt after restart", () => {
		for (const start of [waiting, launched]) {
			const cancelled = advance(start, { kind: "cancel" }, 150);
			expectClosed(cancelled, "cancelled");
			const fresh = advance(cancelled, { kind: "restart" }, 200);
			expect(fresh).toEqual(freshDemo(2));
			const next = advance(fresh, { kind: "sign-in" }, 201);
			expect(advance(next, success, 202)).toBe(next);
			const stale = simulateLauncher(
				{ ...next.binding, attempt: launched.binding.attempt },
				"included",
			);
			expect(advance(next, { kind: "reply", reply: stale }, 203)).toBe(next);
		}
		expect(advance(ready, { kind: "restart" }, 250)).toEqual(freshDemo(2));
	});
});
