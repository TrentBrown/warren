/**
 * The resumable event cursor for `warren tail` (warren#22).
 *
 * Two facts about stored run events shape it:
 *
 *   - `seq` is not unique per run. Sandbox events keep the sandbox's own
 *     `seq`, while warren-authored events (`steer.sent`, stamps) take
 *     `max(seq)+1` at write time, so a steer usually collides with the
 *     agent's next event.
 *   - A row can be committed late: its writer reads `max(seq)` one database
 *     round trip before the insert, so newer rows may already be stored.
 *
 * The cursor therefore names the highest emitted `seq` plus the id of every
 * emitted event within the last {@link CURSOR_WINDOW} seqs:
 * `"<seq>:<id>[.<id>...]"`. Readers treat it as opaque. Resuming asks for
 * every event after `seq - WINDOW - 1` and drops events below the window
 * and events whose id the cursor holds, so ties (in any arrival order) and
 * late rows inside the window are emitted exactly once. A row committed
 * after WINDOW or more newer seqs were stored would be missed; that bound is
 * part of the documented contract.
 *
 * A bare `"<seq>"` (from `--after <seq>`) means "every event after this
 * seq", the same as `--from-seq`.
 */

import { ValidationError } from "../core/errors.ts";

/** How many seqs below the newest emitted one the cursor still covers. */
export const CURSOR_WINDOW = 16;

/** The subset of a run event the cursor reads. */
export interface CursorEvent {
	readonly id: number;
	readonly seq: number;
}

/**
 * A parsed cursor. Events with `seq <= floor` are covered outright (a bare
 * `--after <seq>` sets it); `events` holds the emitted events inside the
 * window above `max(floor, seq - CURSOR_WINDOW - 1)`.
 */
export interface TailCursor {
	readonly seq: number;
	readonly floor: number;
	readonly events: readonly CursorEvent[];
}

const NON_NEGATIVE_INT = /^(0|[1-9][0-9]*)$/;

function parseNonNegativeInt(text: string): number | null {
	if (!NON_NEGATIVE_INT.test(text)) return null;
	const value = Number(text);
	return Number.isSafeInteger(value) ? value : null;
}

/** Highest covered seq below the window: everything at or below it is covered. */
function lowerBound(cursor: TailCursor): number {
	return Math.max(cursor.floor, cursor.seq - CURSOR_WINDOW - 1);
}

/**
 * Render a cursor as its opaque string form: `<seq>` for a bare cursor,
 * else `<seq>:<part>[.<part>...]` where a part is `<id>` for an event at
 * `seq` or `<id>-<offset>` for one `offset` seqs below it, plus `/<floor>`
 * while a bare floor still sits inside the window.
 */
export function formatCursor(cursor: TailCursor): string {
	if (cursor.events.length === 0) return String(cursor.floor);
	const parts = cursor.events.map((e) => {
		const offset = cursor.seq - e.seq;
		return offset === 0 ? String(e.id) : `${e.id}-${offset}`;
	});
	const floor = cursor.floor >= 0 ? `/${cursor.floor}` : "";
	return `${cursor.seq}:${parts.join(".")}${floor}`;
}

function parseCursorPart(seq: number, part: string): CursorEvent | null {
	const [idText, offsetText, ...rest] = part.split("-");
	const id = parseNonNegativeInt(idText ?? "");
	const offset = offsetText === undefined ? 0 : parseNonNegativeInt(offsetText);
	if (id === null || offset === null || rest.length > 0) return null;
	if (offset > CURSOR_WINDOW || offset > seq) return null;
	return { id, seq: seq - offset };
}

/**
 * Parse a `--after` value: a cursor a `--json` record reported, or a bare
 * `<seq>`. Anything else is a usage error, never "from the start".
 */
export function parseCursor(text: string): TailCursor {
	const [seqText, tail, ...rest] = text.split(":");
	const seq = parseNonNegativeInt(seqText ?? "");
	if (seq === null || rest.length > 0) throw invalidCursor(text);
	if (tail === undefined) return { seq, floor: seq, events: [] };
	const [partsText, floorText, ...more] = tail.split("/");
	const floor = floorText === undefined ? -1 : parseNonNegativeInt(floorText);
	if (floor === null || floor >= seq || more.length > 0) throw invalidCursor(text);
	const events = (partsText ?? "").split(".").map((part) => parseCursorPart(seq, part));
	if (events.some((e) => e === null || e.seq <= floor)) throw invalidCursor(text);
	return { seq, floor, events: events as CursorEvent[] };
}

function invalidCursor(text: string): ValidationError {
	return new ValidationError(`invalid --after cursor ${JSON.stringify(text)}`, {
		recoveryHint:
			"pass the cursor a previous `warren ... --json` event or tail record reported, or a bare event seq",
	});
}

/** A bare cursor: every event after `seq` (`--after <seq>`, `--from-seq`). */
export function bareCursor(seq: number): TailCursor {
	return { seq, floor: seq, events: [] };
}

/**
 * The `since` value to request (the server returns `seq > since`) so the
 * window is re-read. `undefined` means "from the start".
 */
export function sinceForCursor(cursor: TailCursor | null): number | undefined {
	if (cursor === null) return undefined;
	const since = lowerBound(cursor);
	return since >= 0 ? since : undefined;
}

/** True when the reader positioned at `cursor` already emitted (or passed) `event`. */
export function isCovered(cursor: TailCursor | null, event: CursorEvent): boolean {
	if (cursor === null) return false;
	if (event.seq <= lowerBound(cursor)) return true;
	return cursor.events.some((e) => e.id === event.id);
}

/**
 * The cursor after emitting `event`. The window slides to the highest seq
 * seen and keeps only the events still inside it.
 */
export function advanceCursor(cursor: TailCursor | null, event: CursorEvent): TailCursor {
	const seq = cursor === null ? event.seq : Math.max(cursor.seq, event.seq);
	// A bare floor matters only while it sits inside the window; below it,
	// the window bound covers the same events, so drop it (-1 = none).
	const prev = cursor === null ? -1 : cursor.floor;
	const floor = prev > seq - CURSOR_WINDOW - 1 ? prev : -1;
	const lower = Math.max(floor, seq - CURSOR_WINDOW - 1);
	const prior = cursor === null ? [] : cursor.events;
	const events = [...prior.filter((e) => e.id !== event.id), { id: event.id, seq: event.seq }];
	return { seq, floor, events: events.filter((e) => e.seq > lower) };
}
