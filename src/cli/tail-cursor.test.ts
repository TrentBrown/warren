import { describe, expect, test } from "bun:test";
import {
	advanceCursor,
	bareCursor,
	CURSOR_WINDOW,
	type CursorEvent,
	formatCursor,
	isCovered,
	parseCursor,
	sinceForCursor,
	type TailCursor,
} from "./tail-cursor.ts";

/** What the server returns for `?since=`: every stored row with `seq > since`, in storage order. */
function serverRead(stored: readonly CursorEvent[], since: number | undefined): CursorEvent[] {
	return stored.filter((e) => since === undefined || e.seq > since);
}

/** One reader pass from `cursor` over `stored`, emitting uncovered events. */
function readFrom(
	stored: readonly CursorEvent[],
	cursor: TailCursor | null,
): { emitted: CursorEvent[]; cursor: TailCursor | null } {
	let at = cursor;
	const emitted: CursorEvent[] = [];
	for (const event of serverRead(stored, sinceForCursor(at))) {
		if (isCovered(at, event)) continue;
		emitted.push(event);
		at = advanceCursor(at, event);
	}
	return { emitted, cursor: at };
}

/** Stop after `n` events, round-trip the cursor through its string form, resume. */
function splitAndResume(stored: readonly CursorEvent[], n: number): CursorEvent[] {
	let at: TailCursor | null = null;
	const emitted: CursorEvent[] = [];
	for (const event of serverRead(stored, undefined).slice(0, n)) {
		if (isCovered(at, event)) continue;
		emitted.push(event);
		at = advanceCursor(at, event);
	}
	const resumed = at === null ? null : parseCursor(formatCursor(at));
	return [...emitted, ...readFrom(stored, resumed).emitted];
}

const ids = (events: readonly CursorEvent[]): number[] => events.map((e) => e.id);

describe("tail cursor", () => {
	const tied: CursorEvent[] = [
		{ id: 1, seq: 1 },
		{ id: 2, seq: 2 },
		{ id: 3, seq: 3 },
		{ id: 4, seq: 3 },
		{ id: 5, seq: 3 },
		{ id: 6, seq: 4 },
	];
	const reversedTies: CursorEvent[] = [
		{ id: 1, seq: 1 },
		{ id: 2, seq: 2 },
		{ id: 5, seq: 3 },
		{ id: 4, seq: 3 },
		{ id: 3, seq: 3 },
		{ id: 6, seq: 4 },
	];

	for (const [name, stored] of [
		["ascending ids", tied],
		["reversed ids", reversedTies],
	] as const) {
		test(`resumes-at-every-split-without-gaps-or-repeats (${name})`, () => {
			for (let n = 0; n <= stored.length; n++) {
				expect(ids(splitAndResume(stored, n))).toEqual(ids(stored));
			}
		});
	}

	test("emits-a-row-committed-late-inside-the-window-exactly-once", () => {
		const before: CursorEvent[] = [
			{ id: 1, seq: 1 },
			{ id: 2, seq: 2 },
			{ id: 4, seq: 4 },
		];
		const first = readFrom(before, null);
		// A steer read max(seq)=2 and commits seq 3 after seq 4 was stored.
		const after = [...before, { id: 9, seq: 3 }, { id: 10, seq: 5 }];
		const resumed = parseCursor(formatCursor(first.cursor as TailCursor));
		const second = readFrom(after, resumed);
		expect(ids([...first.emitted, ...second.emitted]).sort((a, b) => a - b)).toEqual([
			1, 2, 4, 9, 10,
		]);
	});

	test("emits-a-row-committed-after-exactly-16-newer-seqs-and-drops-one-after-17", () => {
		// The late row has seq 1; the reader has already seen seqs 2..(1+n).
		const lateAfter = (newer: number): CursorEvent[] => {
			const stored = Array.from({ length: newer }, (_, i) => ({ id: i + 1, seq: i + 2 }));
			const first = readFrom(stored, null);
			const resumed = parseCursor(formatCursor(first.cursor as TailCursor));
			return readFrom([...stored, { id: 99, seq: 1 }], resumed).emitted;
		};
		expect(CURSOR_WINDOW).toBe(16);
		expect(ids(lateAfter(16))).toEqual([99]);
		expect(ids(lateAfter(17))).toEqual([]);
	});

	test("drops-a-row-committed-later-than-the-window", () => {
		const stored: CursorEvent[] = Array.from({ length: CURSOR_WINDOW + 3 }, (_, i) => ({
			id: i + 1,
			seq: i + 2,
		}));
		const first = readFrom(stored, null);
		const late = readFrom([...stored, { id: 99, seq: 1 }], first.cursor);
		expect(late.emitted).toEqual([]);
	});

	test("bare-seq-cursor-means-after-that-seq-and-keeps-its-floor", () => {
		const stored: CursorEvent[] = [
			{ id: 1, seq: 1 },
			{ id: 2, seq: 5 },
			{ id: 3, seq: 6 },
			{ id: 4, seq: 7 },
		];
		const first = readFrom(stored.slice(0, 3), parseCursor("5"));
		expect(ids(first.emitted)).toEqual([3]);
		const again = readFrom(stored, parseCursor(formatCursor(first.cursor as TailCursor)));
		expect(ids(again.emitted)).toEqual([4]);
	});

	test("formats-the-usual-cursor-as-seq-colon-id", () => {
		expect(formatCursor(advanceCursor(null, { id: 345, seq: 12 }))).toMatch(/^12:(.*\.)?345$/);
		expect(formatCursor(bareCursor(7))).toBe("7");
	});

	test("round-trips-through-the-string-form", () => {
		let at: TailCursor | null = parseCursor("3");
		for (const event of tied.filter((e) => e.seq > 3)) at = advanceCursor(at, event);
		const cursor = at as TailCursor;
		expect(parseCursor(formatCursor(cursor))).toEqual(cursor);
	});

	for (const bad of ["", "x", "-1", "1:", "1:a", "3:1-99", "3:1/5", "3:1-1/2", "1:2:3", "01"]) {
		test(`rejects-malformed-cursor ${JSON.stringify(bad)}`, () => {
			expect(() => parseCursor(bad)).toThrow("invalid --after cursor");
		});
	}
});
