/**
 * Coordinator identity routes (docs/design/coordinators.md). A thin HTTP
 * surface over `src/coordinators/service.ts`, which owns every rule.
 * `POST /coordinators` is `dispatch` (creating a coordinator prepares a
 * dispatch); the reads are `readOperator`, never public (declared in
 * `./route-table.ts`).
 *
 * Bodies are wrapped: `{coordinator}`, `{coordinators}`, and the worker list
 * `{coordinatorId, runs, total, cursor}`.
 */

import {
	type CoordinatorsDeps,
	type CoordinatorWorkersDeps,
	createCoordinator,
	listCoordinators,
	listCoordinatorWorkers,
	requireCoordinator,
} from "../../coordinators/service.ts";
import { createStallThresholdResolver } from "../../coordinators/stall-threshold.ts";
import { loadWarrenConfig } from "../../warren-config/index.ts";
import { OPERATOR_ACTOR } from "../auth.ts";
import { jsonResponse } from "../response.ts";
import type { RouteHandler, ServerDeps } from "../types.ts";
import { readJsonBodyOrEmpty, requireParam } from "./index.ts";

function coordinatorsDeps(deps: ServerDeps): CoordinatorsDeps {
	return {
		coordinators: deps.repos.coordinators,
		...(deps.now !== undefined ? { now: deps.now } : {}),
	};
}

/** `POST /coordinators` — body `{label?}` or none; 201 `{coordinator}`. */
export function createCoordinatorHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const createdBy = (ctx.actor ?? OPERATOR_ACTOR).kind;
		const coordinator = await createCoordinator(
			coordinatorsDeps(deps),
			await readJsonBodyOrEmpty(ctx),
			createdBy,
		);
		return jsonResponse(201, { coordinator });
	};
}

/** `GET /coordinators?limit=` — newest first. */
export function listCoordinatorsHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const coordinators = await listCoordinators(coordinatorsDeps(deps), ctx.url.searchParams);
		return jsonResponse(200, { coordinators });
	};
}

/** `GET /coordinators/:id`. */
export function getCoordinatorHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const coordinator = await requireCoordinator(coordinatorsDeps(deps), requireParam(ctx, "id"));
		return jsonResponse(200, { coordinator });
	};
}

/**
 * The worker list's deps: the coordinator store, attention's event and
 * question reads, and each project's stall threshold from its cached
 * `.warren/config.yaml` (docs/design/coordinators.md, "Attention and waiting").
 */
function workersDeps(deps: ServerDeps): CoordinatorWorkersDeps {
	const stallThreshold = createStallThresholdResolver({
		getProject: (id) => deps.repos.projects.get(id),
		loadConfig: (projectId, projectPath) =>
			deps.warrenConfigs !== undefined
				? deps.warrenConfigs.get(projectId, projectPath)
				: loadWarrenConfig({ projectPath }),
	});
	return {
		...coordinatorsDeps(deps),
		events: deps.repos.events,
		questions: deps.repos.questions,
		steers: deps.repos.steers,
		stallThreshold,
	};
}

/** `GET /coordinators/:id/runs?changedSince=` — the workers and a change cursor. */
export function listCoordinatorRunsHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const body = await listCoordinatorWorkers(
			workersDeps(deps),
			requireParam(ctx, "id"),
			ctx.url.searchParams.get("changedSince"),
		);
		return jsonResponse(200, body);
	};
}

/** The four builders under short names, for `ROUTE_TABLE`'s one-line entries. */
export const COORDINATOR_HANDLERS = {
	create: createCoordinatorHandler,
	list: listCoordinatorsHandler,
	get: getCoordinatorHandler,
	runs: listCoordinatorRunsHandler,
} as const;
