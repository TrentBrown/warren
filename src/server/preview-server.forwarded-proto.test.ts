/**
 * `WARREN_TRUST_FORWARDED_PROTO` on the dedicated path-mode preview listener.
 * The main listener's scheme rewrite is covered in `server.test.ts`. This file
 * proves the preview origin applies the same rewrite when it sits behind a
 * TLS-terminating proxy, and leaves the scheme alone by default.
 */

import { describe, expect, test } from "bun:test";
import type { Repos } from "../db/repos/index.ts";
import { bootPreviewSurface } from "./main/preview-wiring.ts";
import { type PreviewServerOptions, startPreviewServer } from "./preview-server.ts";
import type { Logger, PreviewProxyHandler } from "./types.ts";

const logger = {
	info: () => {},
	warn: () => {},
	error: () => {},
	debug: () => {},
} as unknown as Logger;

/** A proxy that records the scheme the listener handed it and answers 200. */
function recordingProxy(): { proxy: PreviewProxyHandler; schemes: string[] } {
	const schemes: string[] = [];
	const proxy: PreviewProxyHandler = async (request, url) => {
		schemes.push(`${url.protocol}|${new URL(request.url).protocol}`);
		return new Response("ok");
	};
	return { proxy, schemes };
}

async function hit(trustForwardedProto: boolean | undefined, forwarded: string | null) {
	const { proxy, schemes } = recordingProxy();
	const handle = startPreviewServer({
		hostname: "127.0.0.1",
		port: 0,
		proxy,
		logger,
		...(trustForwardedProto !== undefined ? { trustForwardedProto } : {}),
	});
	try {
		const res = await fetch(`${handle.url}/p/run_abc/`, {
			headers: forwarded !== null ? { "x-forwarded-proto": forwarded } : {},
		});
		expect(res.status).toBe(200);
		return schemes;
	} finally {
		await handle.stop();
	}
}

describe("startPreviewServer forwarded-proto trust", () => {
	test("rewrites the scheme from X-Forwarded-Proto when trusted", async () => {
		expect(await hit(true, "https")).toEqual(["https:|https:"]);
	});

	test("takes the first value of a comma-separated header", async () => {
		expect(await hit(true, "https, http")).toEqual(["https:|https:"]);
	});

	test("ignores the header by default (client-forgeable without a proxy)", async () => {
		expect(await hit(undefined, "https")).toEqual(["http:|http:"]);
		expect(await hit(false, "https")).toEqual(["http:|http:"]);
	});

	test("keeps the scheme when trusted but the header is absent", async () => {
		expect(await hit(true, null)).toEqual(["http:|http:"]);
	});
});

describe("bootPreviewSurface forwarded-proto wiring", () => {
	/** Boot a path-mode TCP surface, capturing the options its listener factory receives. */
	async function listenerOptions(trustForwardedProto: boolean | undefined) {
		const seen: PreviewServerOptions[] = [];
		const surface = bootPreviewSurface({
			token: "secret",
			previewLaunchConfig: { mode: "path", host: null, port: null },
			previewPorts: true,
			repos: {} as Repos,
			logger,
			transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
			...(trustForwardedProto !== undefined ? { trustForwardedProto } : {}),
			startListener: (opts) => {
				seen.push(opts);
				return startPreviewServer(opts);
			},
		});
		await surface.previewListener?.stop();
		return seen;
	}

	test("passes the flag through to the dedicated preview listener", async () => {
		const seen = await listenerOptions(true);
		expect(seen).toHaveLength(1);
		expect(seen[0]?.trustForwardedProto).toBe(true);
	});

	test("defaults the dedicated listener's trust to false", async () => {
		expect((await listenerOptions(undefined))[0]?.trustForwardedProto).toBe(false);
		expect((await listenerOptions(false))[0]?.trustForwardedProto).toBe(false);
	});
});
