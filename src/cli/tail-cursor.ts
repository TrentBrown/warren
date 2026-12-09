/**
 * The resumable event cursor for `warren tail` (warren#22, warren#26).
 *
 * A run's event `seq` is unique and assigned at insert, and rows become
 * visible in increasing `seq` order (warren#26). So "every event after seq
 * N" is a lossless position, and the cursor this version prints is the bare
 * decimal `seq` of the last emitted event: `"<seq>"`. Readers treat it as
 * opaque.
 *
 * Two other forms exist only to carry cursors from before warren#26 across
 * the upgrade without loss:
 *
 *   - **Legacy** `"<seq>:<part>[.<part>...][/<floor>]"` (#22): a part is
 *     `<id>` for an event at `seq` or `<id>-<offset>` for one `offset` seqs
 *     below. Resuming reads every event after `max(floor, seq - 17)` and
 *     skips the listed ids, exactly the window #22 promised. Event ids are
 *     unchanged by the upgrade and `seq` values only moved up, so that read
 *     still returns every event the legacy cursor had not emitted.
 *   - **Transitional** `"<seq>~<id>[.<id>...]"`: after an event emitted from
 *     a legacy read, the listed ids not yet passed still need skipping.
 *     Resuming reads every event after `seq` and skips those ids. Once the
 *     read passes them all, the cursor is bare again.
 */

import { ValidationError } from "../core/errors.ts";

/** The #22 window: a legacy cursor covered the 16 seqs below its own. */
const LEGACY_WINDOW = 16;

/** The subset of a run event the cursor reads. */
export interface CursorEvent {
	readonly id: number;
	readonly seq: number;
}

/**
 * A parsed cursor: every event with `seq <= after` is covered, and so is
 * every event whose id is in `skip`. `after` is -1 for "from the start".
 */
export interface TailCursor {
	readonly after: number;
	readonly skip: readonly number[];
}

const NON_NEGATIVE_INT = /^(0|[1-9][0-9]*)$/;

function parseNonNegativeInt(text: string): number | null {
	if (!NON_NEGATIVE_INT.test(text)) return null;
	const value = Number(text);
	return Number.isSafeInteger(value) ? value : null;
}

/** Render a cursor as its opaque string form: `<seq>`, or `<seq>~<ids>` while ids remain. */
export function formatCursor(cursor: TailCursor): string {
	const after = String(Math.max(cursor.after, 0));
	return cursor.skip.length === 0 ? after : `${after}~${cursor.skip.join(".")}`;
}

/** The ids of a legacy cursor's parts, or null when a part is malformed. */
function parseLegacyParts(seq: number, partsText: string, floor: number): number[] | null {
	const ids: number[] = [];
	for (const part of partsText.split(".")) {
		const [idText, offsetText, ...rest] = part.split("-");
		const id = parseNonNegativeInt(idText ?? "");
		const offset = offsetText === undefined ? 0 : parseNonNegativeInt(offsetText);
		if (id === null || offset === null || rest.length > 0) return null;
		if (offset > LEGACY_WINDOW || offset > seq || seq - offset <= floor) return null;
		ids.push(id);
	}
	return ids;
}

/** A legacy #22 cursor: read after its window bound, skipping its ids. */
function parseLegacy(seq: number, tail: string): TailCursor | null {
	const [partsText, floorText, ...more] = tail.split("/");
	const floor = floorText === undefined ? -1 : parseNonNegativeInt(floorText);
	if (floor === null || floor >= seq || more.length > 0) return null;
	const ids = parseLegacyParts(seq, partsText ?? "", floor);
	if (ids === null) return null;
	return { after: Math.max(floor, seq - LEGACY_WINDOW - 1, -1), skip: ids };
}

/** A transitional cursor: read after `seq`, skipping the listed ids. */
function parseTransitional(seq: number, idsText: string): TailCursor | null {
	const ids = idsText.split(".").map(parseNonNegativeInt);
	if (ids.some((id) => id === null)) return null;
	return { after: seq, skip: ids as number[] };
}

/**
 * Parse a `--after` value: a cursor a `--json` record reported (bare,
 * transitional or legacy), or a bare `<seq>`. Anything else is a usage
 * error, never "from the start".
 */
export function parseCursor(text: string): TailCursor {
	const parsed = parseCursorForm(text);
	if (parsed === null) throw invalidCursor(text);
	return parsed;
}

/** Pick the form by its separator (`:` legacy, `~` transitional, none bare), then parse it. */
function parseCursorForm(text: string): TailCursor | null {
	const legacy = text.split(":");
	const transitional = text.split("~");
	if (legacy.length > 2 || transitional.length > 2) return null;
	if (legacy.length === 2 && transitional.length === 2) return null;
	const [seqText, rest] = legacy.length === 2 ? legacy : transitional;
	const seq = parseNonNegativeInt(seqText ?? "");
	if (seq === null) return null;
	if (rest === undefined) return bareCursor(seq);
	return legacy.length === 2 ? parseLegacy(seq, rest) : parseTransitional(seq, rest);
}

function invalidCursor(text: string): ValidationError {
	return new ValidationError(`invalid --after cursor ${JSON.stringify(text)}`, {
		recoveryHint:
			"pass the cursor a previous `warren ... --json` event or tail record reported, or a bare event seq",
	});
}

/** A bare cursor: every event after `seq` (`--after <seq>`, `--from-seq`). */
export function bareCursor(seq: number): TailCursor {
	return { after: seq, skip: [] };
}

/**
 * The `since` value to request (the server returns `seq > since`).
 * `undefined` means "from the start".
 */
export function sinceForCursor(cursor: TailCursor | null): number | undefined {
	if (cursor === null || cursor.after < 0) return undefined;
	return cursor.after;
}

/** True when the reader positioned at `cursor` already emitted (or passed) `event`. */
export function isCovered(cursor: TailCursor | null, event: CursorEvent): boolean {
	if (cursor === null) return false;
	return event.seq <= cursor.after || cursor.skip.includes(event.id);
}

/**
 * The cursor after the reader reached `event` in `seq` order, whether it
 * emitted it or skipped it as covered. Everything up to `event.seq` is now
 * behind the reader, and a skipped id it passed no longer needs skipping.
 */
export function advanceCursor(cursor: TailCursor | null, event: CursorEvent): TailCursor {
	if (cursor === null) return bareCursor(event.seq);
	return {
		after: Math.max(cursor.after, event.seq),
		skip: cursor.skip.filter((id) => id !== event.id),
	};
}
