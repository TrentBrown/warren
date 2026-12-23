import { resolveRuntimeKind } from "../../runtime/registry.ts";
import { resolveAuthKind } from "../auth.ts";
import type { ServerDeps } from "../types.ts";

// Require agreement between configured and booted runtime on both surfaces.
export function relayPlacement(
	deps: ServerDeps,
	operator: boolean | undefined,
	facts: { runtime: string; authMode: string } = {
		runtime: resolveRuntimeKind(),
		authMode: resolveAuthKind(),
	},
) {
	return (
		operator === true &&
		deps.runtimeProvider?.kind === "local" &&
		facts.runtime === "local" &&
		facts.authMode === "token"
	);
}
