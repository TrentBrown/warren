import { describe, expect, test } from "bun:test";
import { ANONYMOUS_ACTOR, OPERATOR_ACTOR, policyAllows, runScopedActor } from "../auth.ts";
import { API_ROUTE_POLICIES } from "./index.ts";

/**
 * Governed delivery authorization (docs/design/governed-delivery.md) is an
 * operator act: both routes demand `dispatch`, which a `readPublic`
 * spectator lacks. A run-scoped callback token holds `dispatch` only for its
 * pinned callback routes, and the handler test proves its 403.
 */
describe("delivery-authorization route policy", () => {
	const routes = API_ROUTE_POLICIES.filter((r) => r.pattern === "/runs/:id/delivery-authorization");

	test("both methods are registered with the dispatch policy", () => {
		expect(routes.map((r) => `${r.method}:${r.policy}`).sort()).toEqual([
			"DELETE:dispatch",
			"POST:dispatch",
		]);
	});

	test("a public spectator is refused and the operator is admitted", () => {
		for (const r of routes) {
			expect(policyAllows(ANONYMOUS_ACTOR, r.policy)).toBe(false);
			expect(policyAllows(OPERATOR_ACTOR, r.policy)).toBe(true);
		}
		expect(runScopedActor("run_x").kind).toBe("run");
	});
});
