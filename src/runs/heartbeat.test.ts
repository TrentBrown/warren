import { describe, expect, test } from "bun:test";
import type { EventRow } from "../db/schema.ts";
import { heartbeatIdleMs, isStalled } from "./heartbeat.ts";

const NOW = new Date("2026-12-07T10:30:00.000Z");

function events(ts: string | null) {
	return {
		listTail: async (): Promise<EventRow[]> => (ts === null ? [] : [{ ts } as EventRow]),
	};
}

describe("heartbeatIdleMs", () => {
	test("anchors on the newest event, then startedAt", async () => {
		const run = { id: "r", startedAt: "2026-12-07T10:00:00.000Z", createdAt: 0 };
		expect(await heartbeatIdleMs(events("2026-12-07T10:20:00.000Z"), run, NOW)).toBe(600_000);
		expect(await heartbeatIdleMs(events(null), run, NOW)).toBe(1_800_000);
	});

	test("falls back to createdAt only when asked", async () => {
		const run = { id: "r", startedAt: null, createdAt: Date.parse("2026-12-07T10:10:00.000Z") };
		expect(await heartbeatIdleMs(events(null), run, NOW)).toBeNull();
		expect(await heartbeatIdleMs(events(null), run, NOW, { createdAtFallback: true })).toBe(
			1_200_000,
		);
	});

	test("an unparseable anchor is unknown", async () => {
		const run = { id: "r", startedAt: "not a date" };
		expect(await heartbeatIdleMs(events(null), run, NOW)).toBeNull();
		expect(await heartbeatIdleMs(events("garbage"), run, NOW)).toBeNull();
	});
});

describe("isStalled", () => {
	test("stalls unfinished runs at the threshold, never finished ones or an unknown heartbeat", () => {
		expect(isStalled("running", 999, 1_000)).toBe(false);
		expect(isStalled("running", 1_000, 1_000)).toBe(true);
		expect(isStalled("queued", 1_000, 1_000)).toBe(true);
		for (const state of ["succeeded", "failed", "cancelled"] as const) {
			expect(isStalled(state, 10_000, 1_000)).toBe(false);
		}
		expect(isStalled("running", null, 1_000)).toBe(false);
	});
});
