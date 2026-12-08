/**
 * The `changedSince` cursor of `GET /coordinators/:id/runs`
 * (docs/design/coordinators.md, "Change cursor").
 *
 * Stateless: the cursor is the set of the workers' fingerprints at read
 * time. A worker's fingerprint is the first 8 bytes of SHA-256 over the
 * coordinator ID, the run ID and what a coordinator acts on: `state`,
 * `failureReason`, `prUrl`, `prState`, `endedAt`, and (warren#27) the
 * attention reasons, the open question IDs and the Warren lifecycle notice
 * count (`./attention.ts`), and the worker's steer count
 * (docs/design/steering-authority.md). A later read lists the workers whose current
 * fingerprint is not in the set: new workers and changed ones. Cost and token
 * counters and transcript events are left out on purpose, so a running
 * worker does not read as changed on every poll.
 *
 * Encoding: `c1.` + base64url (no padding) of the sorted fingerprints. A
 * cursor from another coordinator matches nothing, so every worker reads as
 * changed: a repeat, never a miss.
 */

import { createHash } from "node:crypto";
import { ValidationError } from "../core/errors.ts";
import { COORDINATOR_CURSOR_PREFIX } from "../core/wire-coordinator.ts";
import type { CoordinatorWorkerRow } from "../db/repos/coordinators.ts";
import type { WorkerAttention } from "./attention.ts";

const FINGERPRINT_BYTES = 8;
/** Decoded fingerprints a cursor may carry; far above the worker limit. */
const MAX_CURSOR_FINGERPRINTS = 10_000;
const BASE64URL_RE = /^[A-Za-z0-9_-]*$/;

/** The hex fingerprint of one worker's coordinator-visible status. */
export function workerFingerprint(
	coordinatorId: string,
	worker: CoordinatorWorkerRow,
	attention: WorkerAttention,
	steerCount = 0,
): string {
	const fields = [
		worker.state,
		worker.failureReason,
		worker.prUrl,
		worker.prState,
		worker.endedAt,
		attention.reasons,
		attention.openQuestionIds,
		attention.noticeCount,
		steerCount,
	];
	return createHash("sha256")
		.update(`${coordinatorId}\0${worker.id}\0${JSON.stringify(fields)}`)
		.digest()
		.subarray(0, FINGERPRINT_BYTES)
		.toString("hex");
}

/** Encode a set of hex fingerprints as a cursor. */
export function encodeCursor(fingerprints: readonly string[]): string {
	const bytes = Buffer.from([...fingerprints].sort().join(""), "hex");
	return `${COORDINATOR_CURSOR_PREFIX}${bytes.toString("base64url")}`;
}

/** Decode a cursor into its set of hex fingerprints; a malformed cursor is a 400. */
export function decodeCursor(cursor: string): ReadonlySet<string> {
	const malformed = (why: string) =>
		new ValidationError(`?changedSince is not a cursor this server issued: ${why}`, {
			recoveryHint: "pass the `cursor` from a previous response, or omit changedSince",
		});
	if (!cursor.startsWith(COORDINATOR_CURSOR_PREFIX)) {
		throw malformed(`expected the '${COORDINATOR_CURSOR_PREFIX}' prefix`);
	}
	const payload = cursor.slice(COORDINATOR_CURSOR_PREFIX.length);
	if (!BASE64URL_RE.test(payload)) throw malformed("invalid base64url");
	const bytes = Buffer.from(payload, "base64url");
	if (bytes.toString("base64url") !== payload) throw malformed("invalid base64url");
	if (bytes.length % FINGERPRINT_BYTES !== 0) throw malformed("truncated fingerprint");
	if (bytes.length / FINGERPRINT_BYTES > MAX_CURSOR_FINGERPRINTS) throw malformed("too long");
	const set = new Set<string>();
	for (let i = 0; i < bytes.length; i += FINGERPRINT_BYTES) {
		set.add(bytes.subarray(i, i + FINGERPRINT_BYTES).toString("hex"));
	}
	return set;
}
