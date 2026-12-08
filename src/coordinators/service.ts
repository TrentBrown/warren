/**
 * Coordinator identity (docs/design/coordinators.md): the one implementation
 * the HTTP handlers and the dispatch path call.
 *
 * - `createCoordinator` mints a `crd_` ID and stores it with its label.
 * - `requireCoordinator` is the single existence check. Dispatch uses it
 *   through `assertCoordinatorAccepts`; the later steer work uses it to
 *   resolve a steer's sender.
 * - `listCoordinatorWorkers` returns a coordinator's workers, each with its
 *   attention reasons (`./attention.ts`), and a change cursor (`./cursor.ts`).
 *
 * Every refusal happens before any write, so a refused request stores
 * nothing.
 */

import { NotFoundError, ValidationError } from "../core/errors.ts";
import { generateId, isId } from "../core/ids.ts";
import type { ActorKind } from "../core/wire.ts";
import {
	COORDINATOR_LABEL_MAX_CHARS,
	COORDINATOR_WORKER_LIMIT,
	type CoordinatorRunsView,
	type CoordinatorView,
} from "../core/wire-coordinator.ts";
import type { CoordinatorsRepo } from "../db/repos/coordinators.ts";
import type { SteersRepo } from "../db/repos/steers.ts";
import type { CoordinatorRow } from "../db/schema.ts";
import { steerSummariesByRun } from "../steers/views.ts";
import { type AttentionDeps, readAttention, type WorkerAttention } from "./attention.ts";
import { decodeCursor, encodeCursor, workerFingerprint } from "./cursor.ts";
import { CoordinatorWorkerLimitError } from "./errors.ts";

export interface CoordinatorsDeps {
	readonly coordinators: CoordinatorsRepo;
	readonly now?: () => Date;
}

/** `GET /coordinators` page size: default and ceiling. */
const COORDINATOR_LIST_DEFAULT_LIMIT = 50;
const COORDINATOR_LIST_MAX_LIMIT = 500;

const CREATE_FIELDS: ReadonlySet<string> = new Set(["label"]);

function toView(row: CoordinatorRow): CoordinatorView {
	return {
		id: row.id,
		label: row.label,
		createdAt: row.createdAt,
		createdBy: row.createdBy as ActorKind,
	};
}

function parseLabel(body: Readonly<Record<string, unknown>> | null): string | null {
	if (body === null) return null;
	for (const key of Object.keys(body)) {
		if (!CREATE_FIELDS.has(key)) throw new ValidationError(`unknown field '${key}'`);
	}
	const label = body.label;
	// Absent means no label; an explicit null is a malformed value, not "none".
	if (label === undefined) return null;
	if (typeof label !== "string" || label.trim() === "") {
		throw new ValidationError(
			"field 'label' must be a non-blank string when present (omit it for none)",
		);
	}
	if (Array.from(label).length > COORDINATOR_LABEL_MAX_CHARS) {
		throw new ValidationError(
			`field 'label' must be at most ${COORDINATOR_LABEL_MAX_CHARS} characters`,
		);
	}
	return label;
}

/** `POST /coordinators`: body `{label?}` or no body at all. */
export async function createCoordinator(
	deps: CoordinatorsDeps,
	body: Readonly<Record<string, unknown>> | null,
	createdBy: ActorKind,
): Promise<CoordinatorView> {
	const label = parseLabel(body);
	const row = await deps.coordinators.insert({
		id: generateId("coordinator"),
		label,
		createdAt: (deps.now?.() ?? new Date()).toISOString(),
		createdBy,
	});
	return toView(row);
}

/** The one existence check: the coordinator, or `NotFoundError` (404). */
export async function requireCoordinator(
	deps: CoordinatorsDeps,
	id: string,
): Promise<CoordinatorView> {
	const row = await deps.coordinators.get(id);
	if (row === undefined) throw new NotFoundError(`coordinator not found: ${id}`);
	return toView(row);
}

/** `GET /coordinators?limit=`: newest first. */
export async function listCoordinators(
	deps: CoordinatorsDeps,
	params: URLSearchParams,
): Promise<CoordinatorView[]> {
	const raw = params.get("limit");
	let limit = COORDINATOR_LIST_DEFAULT_LIMIT;
	if (raw !== null) {
		const n = Number(raw);
		if (!Number.isInteger(n) || n < 1 || n > COORDINATOR_LIST_MAX_LIMIT || String(n) !== raw) {
			throw new ValidationError(
				`?limit must be an integer from 1 to ${COORDINATOR_LIST_MAX_LIMIT}; got '${raw}'`,
			);
		}
		limit = n;
	}
	return (await deps.coordinators.list(limit)).map(toView);
}

/**
 * Check a dispatch's `coordinatorId` before anything is spawned. Returns the
 * ID to record, or `undefined` when the dispatch names none. Malformed → 400,
 * unknown → 404, a coordinator at its worker limit → 409.
 */
export async function assertCoordinatorAccepts(
	deps: CoordinatorsDeps,
	raw: unknown,
): Promise<string | undefined> {
	// Absent means untagged; an explicit null is refused like any non-ID, so a
	// caller that meant to tag a worker never gets a silent untagged run.
	if (raw === undefined) return undefined;
	if (!isId("coordinator", raw)) {
		throw new ValidationError("field 'coordinatorId' must be a coordinator ID (crd_…)", {
			recoveryHint: "create one with `warren coordinator start` (POST /coordinators)",
		});
	}
	await requireCoordinator(deps, raw);
	if ((await deps.coordinators.countWorkers(raw)) >= COORDINATOR_WORKER_LIMIT) {
		throw new CoordinatorWorkerLimitError(
			`coordinator ${raw} already has ${COORDINATOR_WORKER_LIMIT} workers`,
			{ recoveryHint: "start a new coordinator with `warren coordinator start`" },
		);
	}
	return raw;
}

/** The worker list's reads: the coordinator store, attention's, and the steer records. */
export interface CoordinatorWorkersDeps extends CoordinatorsDeps, AttentionDeps {
	readonly steers: Pick<SteersRepo, "summariesForRuns">;
}

/**
 * `GET /coordinators/:id/runs?changedSince=`: every worker, or with a cursor
 * only the new and changed ones, oldest first, plus a fresh cursor over all.
 * Each worker carries its `attention` reasons (`./attention.ts`).
 */
export async function listCoordinatorWorkers(
	deps: CoordinatorWorkersDeps,
	id: string,
	changedSince: string | null,
): Promise<CoordinatorRunsView> {
	const seen = changedSince === null ? null : decodeCursor(changedSince);
	await requireCoordinator(deps, id);
	const rows = await deps.coordinators.listWorkers(id);
	const attention = await readAttention(deps, rows);
	const steers = steerSummariesByRun(await deps.steers.summariesForRuns(rows.map((r) => r.id)));
	const workers = rows.map((row, i) => ({
		...row,
		attention: attention[i]?.reasons ?? [],
		steers: steers.get(row.id) ?? [],
	}));
	const fingerprints = workers.map((worker, i) =>
		workerFingerprint(id, worker, attention[i] ?? EMPTY_ATTENTION, worker.steers.length),
	);
	const runs = seen === null ? workers : workers.filter((_, i) => !seen.has(fingerprints[i] ?? ""));
	return {
		coordinatorId: id,
		runs,
		total: workers.length,
		needsAttention: runs.filter((w) => w.attention.length > 0).length,
		cursor: encodeCursor(fingerprints),
	};
}

const EMPTY_ATTENTION: WorkerAttention = { reasons: [], openQuestionIds: [], noticeCount: null };
