/**
 * SDK calls for coordinator identity (docs/design/coordinators.md), split
 * out of `./client.ts` (file-size budget). Each is a thin call over
 * {@link WarrenClient.request}; the server owns every rule.
 *
 * A coordinating session starts a coordinator once, tags each dispatch with
 * its ID (`CreateRunInput.coordinatorId`), and polls its workers with the
 * returned cursor.
 */

import type { CoordinatorRunsView, CoordinatorView } from "../core/wire-coordinator.ts";
import type { WarrenClient } from "./client.ts";
import type { ListRunsFilter } from "./types.ts";

export type {
	CoordinatorRunsView,
	CoordinatorView,
	CoordinatorWorker,
} from "../core/wire-coordinator.ts";

/** `POST /coordinators` body. */
export interface CreateCoordinatorInput {
	label?: string;
}

/** `POST /coordinators` and `GET /coordinators/:id` body. */
export interface CoordinatorResponse {
	coordinator: CoordinatorView;
}

/** `GET /coordinators` body: newest first. */
export interface ListCoordinatorsResponse {
	coordinators: CoordinatorView[];
}

/** `POST /coordinators` — mint a durable coordinator ID. */
export function createCoordinator(
	client: WarrenClient,
	input: CreateCoordinatorInput = {},
): Promise<CoordinatorResponse> {
	return client.request<CoordinatorResponse>("/coordinators", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(input),
	});
}

/** `GET /coordinators/:id`. */
export function getCoordinator(client: WarrenClient, id: string): Promise<CoordinatorResponse> {
	return client.request<CoordinatorResponse>(`/coordinators/${encodeURIComponent(id)}`);
}

/** `GET /coordinators?limit=`. */
export function listCoordinators(
	client: WarrenClient,
	filter: { limit?: number } = {},
): Promise<ListCoordinatorsResponse> {
	const query = filter.limit !== undefined ? `?limit=${filter.limit}` : "";
	return client.request<ListCoordinatorsResponse>(`/coordinators${query}`);
}

/** `GET /coordinators/:id/runs?changedSince=` — the workers and the next cursor. */
export function listCoordinatorRuns(
	client: WarrenClient,
	id: string,
	options: { changedSince?: string } = {},
): Promise<CoordinatorRunsView> {
	const query =
		options.changedSince !== undefined
			? `?changedSince=${encodeURIComponent(options.changedSince)}`
			: "";
	return client.request<CoordinatorRunsView>(
		`/coordinators/${encodeURIComponent(id)}/runs${query}`,
	);
}

/** The `GET /runs` query string for a {@link ListRunsFilter} ("" when empty). */
export function runsQuery(filter: ListRunsFilter): string {
	const params = new URLSearchParams();
	if (filter.project !== undefined) params.set("project", filter.project);
	if (filter.agent !== undefined) params.set("agent", filter.agent);
	if (filter.limit !== undefined) params.set("limit", String(filter.limit));
	const query = params.toString();
	return query === "" ? "" : `?${query}`;
}
