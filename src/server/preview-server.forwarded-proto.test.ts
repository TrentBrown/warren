/**
 * `WARREN_TRUST_FORWARDED_PROTO` on the dedicated path-mode preview listener.
 * The main listener's scheme rewrite is covered in `server.test.ts`. This file
 * proves the preview origin applies the same rewrite when it sits behind a
 * TLS-terminating proxy, and leaves the scheme alone by default.
 */

import { describe, expect, test } from "bun:test";
import type { Repos } from "../db/repos/index.ts";
import { bootPreviewSurface } from "./main/preview-wiring.ts";
import { startPreviewServer } from "./preview-server.ts";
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
	test("boots the dedicated listener with the flag on", async () => {
		const surface = bootPreviewSurface({
			token: "secret",
			previewLaunchConfig: { mode: "path", host: null, port: null },
			previewPorts: true,
			repos: {} as Repos,
			logger,
			transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
			trustForwardedProto: true,
		});
		try {
			const res = await fetch(`${surface.previewListener?.url}/whoami`, {
				headers: { "x-forwarded-proto": "https" },
			});
			expect(res.status).toBe(404);
		} finally {
			await surface.previewListener?.stop();
		}
	});
});
