/**
 * The API path prefixes (split out of `./route-table.ts` for its file-size
 * budget; re-exported there so existing importers are unchanged).
 */

/**
 * Top-level prefixes the API claims. Any pathname under one of these is
 * an API request: it requires auth (except `/healthz`, see
 * `isAuthExempt`) and the SPA fallback in `ui.ts` refuses to serve
 * `index.html` for it. Kept in sync with `ROUTE_TABLE` by hand — the
 * router patterns are richer than prefixes (`/agents/:name`,
 * `/runs/:id/events`) so we can't derive these without either parsing
 * the patterns or duplicating the policy.
 */
export const API_PREFIXES: readonly string[] = [
	"/agents",
	"/alerts",
	"/analytics",
	"/projects",
	"/runs",
	"/healthz",
	"/readyz",
	"/version",
	"/metrics",
	"/ops",
	"/preview",
	"/plan-runs",
	"/whoami",
	// warren-2eec: instance facts surface (`GET /instance`).
	"/instance",
	"/github-app",
	"/setup", // warren-48f8: the setup-handoff redemption page (an API path, not SPA).
	"/events",
	"/extensions", // warren-1b40: the judge export proxy surface.
	"/forge", // warren-2601: installation repo listing for the Add Project picker.
	"/questions", // the questions inbox (docs/design/questions-inbox.md).
	"/coordinators", // coordinator identity (docs/design/coordinators.md).
];

/**
 * True iff `pathname` is one of the API surfaces above. Cheap prefix
 * scan — a handful of entries, no allocations on the hot path.
 */
export function isApiPath(pathname: string): boolean {
	for (const prefix of API_PREFIXES) {
		if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return true;
	}
	return false;
}
