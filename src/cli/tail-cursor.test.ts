import { describe, expect, test } from "bun:test";
import {
	advanceCursor,
	bareCursor,
	type CursorEvent,
	formatCursor,
	isCovered,
	parseCursor,
	sinceForCursor,
	type TailCursor,
} from "./tail-cursor.ts";

/** What the server returns for `?since=`: every stored row with `seq > since`, in `seq` order. */
function serverRead(stored: readonly CursorEvent[], since: number | undefined): CursorEvent[] {
	return stored.filter((e) => since === undefined || e.seq > since).sort((a, b) => a.seq - b.seq);
}

/**
 * One reader pass from `cursor` over `stored`, as `tail-reader.ts` does it:
 * every row advances the cursor, uncovered rows are emitted. Returns the
 * cursor after each emitted event too.
 */
function readFrom(
	stored: readonly CursorEvent[],
	cursor: TailCursor | null,
	stopAfter = Number.POSITIVE_INFINITY,
): { emitted: CursorEvent[]; cursors: string[]; cursor: TailCursor | null } {
	let at = cursor;
	const emitted: CursorEvent[] = [];
	const cursors: string[] = [];
	for (const event of serverRead(stored, sinceForCursor(at))) {
		if (emitted.length >= stopAfter) break;
		const covered = isCovered(at, event);
		at = advanceCursor(at, event);
		if (covered) continue;
		emitted.push(event);
		cursors.push(formatCursor(at));
	}
	return { emitted, cursors, cursor: at };
}

const ids = (events: readonly CursorEvent[]): number[] => events.map((e) => e.id);

describe("tail cursor (warren#26)", () => {
	// Unique per-run seqs, with gaps, as warren#26 allocates them.
	const stored: CursorEvent[] = [1, 2, 3, 5, 8, 9, 10, 14].map((seq, i) => ({ id: 100 + i, seq }));

	test("prints-a-bare-seq-cursor", () => {
		expect(formatCursor(advanceCursor(null, { id: 345, seq: 12 }))).toBe("12");
		expect(formatCursor(bareCursor(7))).toBe("7");
		expect(readFrom(stored, null).cursors).toEqual(stored.map((e) => String(e.seq)));
	});

	test("resumes-from-every-printed-cursor-without-gaps-or-repeats", () => {
		const { cursors } = readFrom(stored, null);
		cursors.forEach((cursor, i) => {
			const resumed = readFrom(stored, parseCursor(cursor)).emitted;
			expect(ids(resumed)).toEqual(ids(stored.slice(i + 1)));
		});
	});

	test("has-no-window-bound-a-resume-after-any-number-of-events-is-exact", () => {
		const many = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, seq: i + 1 }));
		const first = readFrom(many.slice(0, 40), null);
		const resumed = readFrom(many, parseCursor(formatCursor(first.cursor as TailCursor)));
		expect(ids(resumed.emitted)).toEqual(ids(many.slice(40)));
	});

	test("bare-seq-means-after-that-seq", () => {
		expect(ids(readFrom(stored, parseCursor("5")).emitted)).toEqual([104, 105, 106, 107]);
		expect(ids(readFrom(stored, parseCursor("0")).emitted)).toEqual(ids(stored));
	});

	test("round-trips-bare-and-transitional-cursors", () => {
		for (const text of ["0", "42", "42~7", "42~7.9.11"]) {
			expect(formatCursor(parseCursor(text))).toBe(text);
		}
	});
});

describe("legacy and transitional cursors (warren#26)", () => {
	/**
	 * Before the upgrade, in id order: id 1 at seq 1, id 2 at seq 2, ids 4
	 * and 5 tied at seq 4, then a steer (id 9) committed late at seq 3, then
	 * ids 10 and 11 at seqs 5 and 6. A #22 reader emitted ids 1, 2, 4 and 5
	 * and stopped with this legacy cursor; it never saw id 9.
	 */
	const legacyCursor = "4:5.4.2-2.1-3";
	/** The same rows after the migration: ids kept, seqs renumbered in id order. */
	const migrated: CursorEvent[] = [
		{ id: 1, seq: 1 },
		{ id: 2, seq: 2 },
		{ id: 4, seq: 4 },
		{ id: 5, seq: 5 },
		{ id: 9, seq: 6 },
		{ id: 10, seq: 7 },
		{ id: 11, seq: 8 },
	];

	test("a-legacy-cursor-emits-the-late-row-once-and-skips-every-listed-id", () => {
		const { emitted } = readFrom(migrated, parseCursor(legacyCursor));
		expect(ids(emitted)).toEqual([9, 10, 11]);
	});

	test("resuming-from-each-transitional-cursor-never-re-emits-a-listed-id", () => {
		// Listed ids sitting above the late row after the migration.
		const shifted: CursorEvent[] = [
			{ id: 1, seq: 1 },
			{ id: 9, seq: 2 },
			{ id: 2, seq: 3 },
			{ id: 4, seq: 4 },
			{ id: 10, seq: 5 },
		];
		const start = parseCursor("3:4.2-1");
		const full = readFrom(shifted, start);
		expect(ids(full.emitted)).toEqual([1, 9, 10]);
		expect(full.cursors).toEqual(["1~4.2", "2~4.2", "5"]);
		full.cursors.forEach((cursor, i) => {
			const rest = readFrom(shifted, parseCursor(cursor)).emitted;
			expect(ids(rest)).toEqual(ids(full.emitted.slice(i + 1)));
		});
	});

	test("a-legacy-floor-and-window-bound-the-first-read", () => {
		const rows = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, seq: i + 1 }));
		// Window: 30 - 17 = 13, so the read starts after seq 13.
		expect(sinceForCursor(parseCursor("30:30"))).toBe(13);
		// A floor above the window bound wins.
		expect(sinceForCursor(parseCursor("30:30/20"))).toBe(20);
		// Near the start the window reaches past seq 0: read from the start.
		expect(sinceForCursor(parseCursor("5:5"))).toBeUndefined();
		const { emitted } = readFrom(rows, parseCursor("30:30.29-1"));
		expect(ids(emitted)).toEqual([...rows.slice(13, 28), ...rows.slice(30)].map((r) => r.id));
	});

	for (const bad of [
		"",
		"x",
		"-1",
		"1:",
		"1:a",
		"3:1-99",
		"3:1/5",
		"3:1-1/2",
		"1:2:3",
		"01",
		"3~",
		"3~a",
		"3~1~2",
		"3:1~2",
	]) {
		test(`rejects-malformed-cursor ${JSON.stringify(bad)}`, () => {
			expect(() => parseCursor(bad)).toThrow("invalid --after cursor");
		});
	}
});
