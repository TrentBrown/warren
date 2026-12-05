/**
 * The console link for a question (docs/design/questions-inbox.md §3).
 *
 * A controller links a human to `<baseUrl>/questions/<id>`. The SPA uses a
 * hash router, and `/questions/:id` is also the `readOperator` JSON route, so
 * a browser that opens the link directly (no bearer) would get a 401
 * envelope. This answers exactly that case — a credential-less top-level
 * browser navigation to one question path — with a redirect to the SPA's hash
 * route. The redirect carries no question data. Any request that carries an
 * `Authorization` header, which every API client does, falls through to the
 * normal auth gate and the JSON route.
 */

/** One question id segment; the same shape GateReeve's client accepts. */
const QUESTION_PAGE_PATH = /^\/questions\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/;

function isBrowserNavigation(request: Request): boolean {
	if (request.headers.get("sec-fetch-mode") === "navigate") return true;
	return (request.headers.get("accept") ?? "").toLowerCase().includes("text/html");
}

/**
 * The 302 to `/#/questions/<id>` for a credential-less browser navigation, or
 * `null` when the request must take the normal API path.
 */
export function questionPageRedirect(request: Request, url: URL): Response | null {
	const method = request.method.toUpperCase();
	if (method !== "GET" && method !== "HEAD") return null;
	if (request.headers.has("authorization")) return null;
	const match = QUESTION_PAGE_PATH.exec(url.pathname);
	if (match === null || !isBrowserNavigation(request)) return null;
	return new Response(null, {
		status: 302,
		headers: { location: `/#/questions/${match[1]}`, "cache-control": "no-store" },
	});
}
