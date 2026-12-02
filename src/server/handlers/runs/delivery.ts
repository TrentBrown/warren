/**
 * `POST` / `DELETE /runs/:id/delivery-authorization`
 * (docs/design/governed-delivery.md). Thin HTTP surface over
 * `src/runs/delivery-authorization.ts`, which owns the binding rules.
 */

import {
	authorizeDelivery,
	revokeDeliveryAuthorization,
} from "../../../runs/delivery-authorization.ts";
import { jsonResponse } from "../../response.ts";
import type { RouteHandler, ServerDeps } from "../../types.ts";
import { readJsonBody, requireParam } from "../index.ts";
import { projectRun } from "./lifecycle.ts";

/** The shared seam bag both handlers pass to the domain module. */
function deliveryInput(deps: ServerDeps, runId: string) {
	return {
		runId,
		repos: deps.repos,
		broker: deps.broker,
		...(deps.now !== undefined ? { now: deps.now } : {}),
	};
}

export function authorizeDeliveryHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const body = await readJsonBody(ctx);
		const result = await authorizeDelivery({
			...deliveryInput(deps, requireParam(ctx, "id")),
			body,
		});
		return jsonResponse(200, {
			run: projectRun(result.run, ctx.actor),
			authorization: result.authorization,
			replayed: result.replayed,
		});
	};
}

export function revokeDeliveryHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const result = await revokeDeliveryAuthorization(deliveryInput(deps, requireParam(ctx, "id")));
		return jsonResponse(200, { run: projectRun(result.run, ctx.actor), revoked: result.revoked });
	};
}
