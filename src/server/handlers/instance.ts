/**
 * Instance facts handler (warren-2eec / pl-7e38 step 17) — `GET /instance`.
 *
 * A thin surface over `src/instance/facts.ts`: the domain module owns the
 * projection rules; this handler only resolves the process-level inputs
 * (env, boot-resolved auth kind, db dialect, live uptime) and applies the
 * public reduction. Read-only by construction — there is no mutable
 * server-side settings state to expose.
 */

import { buildInstanceFacts, type InstanceEnv, publicInstanceFacts } from "../../instance/facts.ts";
import { basicReport } from "../../runtime/remote/relay/evidence.ts";
import { type AuthEnv, resolveAuthKind } from "../auth.ts";
import { isPublicOnly } from "../projection.ts";
import { jsonResponse } from "../response.ts";
import type { RouteHandler, ServerDeps } from "../types.ts";
import { relayPlacement } from "./relay-placement.ts";

/**
 * `GET /instance` — boot-time instance facts for the operator console.
 *
 * Policy is `readPublic`, and the body varies with `Authorization`: an
 * operator gets the full facts (db backend, uptime, K8s admission caps),
 * a `WARREN_AUTH=public` spectator gets the reduced static projection
 * (`version`, `runtime`, `authMode`). Never secrets, tokens, connection
 * strings, internal hostnames, or filesystem paths — the domain module's
 * allowlist makes that a structural guarantee, and the acceptance public
 * leak guard (scenario 39) polices the whole mode.
 */
export function instanceFactsHandler(
	deps: ServerDeps,
	env: AuthEnv & InstanceEnv = process.env,
): RouteHandler {
	return async (ctx) => {
		const facts = buildInstanceFacts({
			env,
			authMode: resolveAuthKind(env),
			dbBackend: deps.db?.dialect ?? null,
			uptimeSeconds: process.uptime(),
			// Governed delivery (docs/design/governed-delivery.md): the boot-resolved
			// provider's own capability, so the answer is what dispatch enforces.
			governedDelivery: deps.runtimeProvider?.capabilities.governedDelivery === true,
			// The questions inbox rides the boot-wired repos (docs/design/questions-inbox.md).
			questions: deps.repos?.questions !== undefined,
			coordinators: deps.repos?.coordinators !== undefined,
		});
		const spectator = isPublicOnly(ctx.actor);
		const operator = !spectator && ctx.authenticatedOperator;
		const snapshot = operator && !deps.rehearsal ? await deps.remoteWorker?.snapshot() : undefined;
		const compatible = relayPlacement(deps, operator, facts);
		const hidden = snapshot?.relay.mode === "relay" && !compatible;
		const remoteFixture = hidden ? undefined : snapshot?.remoteFixture;
		const relay =
			operator && !hidden
				? (deps.rehearsal?.() ??
					snapshot?.relay ??
					basicReport(
						"disabled",
						!!(await deps.repos.runs.pendingWorker()),
						false,
						deps.now?.().getTime(),
					))
				: undefined;
		// Body varies with Authorization; Vary keeps a shared cache from
		// serving the operator body to an anonymous visitor.
		return jsonResponse(
			200,
			spectator ? publicInstanceFacts(facts) : { ...facts, remoteFixture, relay },
			{
				headers: { vary: "Authorization", "cache-control": "no-store" },
			},
		);
	};
}
