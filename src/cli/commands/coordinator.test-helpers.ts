/**
 * Shared fixtures for the coordinator CLI suites
 * (docs/design/coordinators.md): a capturing CLI context and a real
 * `WarrenClient` over a routed fetch stub that records every request, so a
 * test sees the exact URLs the CLI sends (and that a usage error sends none).
 */

import { WarrenClient } from "../../client/index.ts";
import { jsonResponse, stub } from "../../client/test-helpers.ts";
import type { CliContext, OutputMode } from "../output.ts";

export interface Captured {
	readonly context: CliContext;
	readonly out: string[];
	readonly err: string[];
}

export function captureContext(output?: OutputMode, command?: string): Captured {
	const out: string[] = [];
	const err: string[] = [];
	const context: CliContext = {
		env: {},
		stdio: {
			stdout: { write: (c) => out.push(c) },
			stderr: { write: (c) => err.push(c) },
		},
		spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
		...(output !== undefined ? { output } : {}),
		...(command !== undefined ? { command } : {}),
	};
	return { context, out, err };
}

export interface Recorded {
	readonly method: string;
	readonly path: string;
	readonly body: unknown;
}

/** Route: `"<METHOD> <path-without-query>"` → [status, body]. `/healthz` answers 200. */
export type Routes = Record<string, readonly [number, unknown]>;

export function routedClient(routes: Routes): { client: WarrenClient; requests: Recorded[] } {
	const requests: Recorded[] = [];
	const fetch = stub(async (input, init) => {
		const url = new URL(String(input));
		const method = init?.method ?? "GET";
		if (url.pathname === "/healthz") return jsonResponse(200, { ok: true });
		const raw = init?.body;
		requests.push({
			method,
			path: `${url.pathname}${url.search}`,
			body: typeof raw === "string" ? JSON.parse(raw) : undefined,
		});
		const route = routes[`${method} ${url.pathname}`];
		if (route === undefined) {
			return jsonResponse(404, { error: { code: "not_found", message: "no route" } });
		}
		return jsonResponse(route[0], route[1]);
	});
	return { client: new WarrenClient({ config: { baseUrl: "https://w.local" }, fetch }), requests };
}
