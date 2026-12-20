import { expect, test } from "bun:test";
import { join } from "node:path";
import { secureRequest } from "../../../src/runtime/remote/https.ts";
import {
	callbackProxy,
	receiveDiagnostic,
	verifyReturn,
} from "../../../src/runtime/remote/relay/callback.ts";
import { channel, exchange, listen } from "../../../src/runtime/remote/relay/channel.ts";
import { rehearsalStatus } from "../../../src/runtime/remote/relay/evidence.ts";
import { tlsFixture } from "../../synthetic-worker/test/external.ts";
import { hostFixture } from "./host-fixture.ts";

test("a pinned disposable return must reach Warren and never establishes worker evidence", async () => {
	using f = hostFixture();
	const tls = tlsFixture(f.root);
	const c = channel("callback", f.link, f.config.callbackKey, join(f.root, "return"));
	const receiver = await listen(c, async (input) => receiveDiagnostic(f.config, input));
	const proxy = callbackProxy(c);
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, tls, fetch: proxy });
	const send = (path: string, token: string) =>
		secureRequest(server.url.origin + path, tls.cert, token, "GET");
	const status = rehearsalStatus(f.config);
	try {
		const captured: Awaited<ReturnType<typeof send>>[] = [];
		await verifyReturn(f.config, async (path, token) => {
			const result = await send(path, token);
			captured.push(result);
			expect(result.text).not.toContain(token);
			return result;
		});
		expect(captured).toHaveLength(1);
		expect(status().paths.filter((p) => p.state === "healthy")).toEqual([]);
		f.issue(f.good());
		expect(status().paths.find((p) => p.id === "fixture")?.state).toBe("healthy");
		expect(status().paths.find((p) => p.id === "callback")?.state).toBe("unverified");
		expect(status().dispatch.allowed).toBe(false);
		const replay = captured[0];
		if (!replay) throw new Error("Missing response");
		await expect(verifyReturn(f.config, async () => replay)).rejects.toThrow();
		await expect(
			verifyReturn(f.config, async (_path, token) => ({
				status: 200,
				validUtf8: true,
				text: JSON.stringify({ answer: token.split(".")[1] }),
			})),
		).rejects.toThrow();
		await expect(
			verifyReturn({ ...f.config, diagnosticKey: f.config.callbackKey }, send),
		).rejects.toThrow();
		await expect(
			verifyReturn({ ...f.config, link: { ...f.link, session: crypto.randomUUID() } }, send),
		).rejects.toThrow();
		await expect(
			verifyReturn(f.config, (path, token) =>
				secureRequest(server.url.origin + path, f.direct.apiCa, token, "GET"),
			),
		).rejects.toThrow();
		await expect(
			verifyReturn({ ...f.config, link: { ...f.link, expiresAt: 1 } }, send),
		).rejects.toThrow();
		for (const op of ["inbox", "finalize-intent", "finalize-result"]) {
			const token = `wrs1.${f.link.contract.runId}.${"a".repeat(64)}`;
			expect((await send(`/runs/${f.link.contract.runId}/${op}`, token)).status).toBe(403);
			await expect(exchange(c, { route: op, token })).rejects.toThrow();
		}
		for (const path of ["/instance", "/diagnostic-return?extra=1", "/diagnostic-return"]) {
			expect((await send(path, "not-a-proof")).status).toBe(403);
		}
		expect(
			(
				await proxy(
					new Request("https://fixture.invalid/diagnostic-return", { method: "POST", body: "bad" }),
				)
			).status,
		).toBe(403);
	} finally {
		await receiver.stop();
		await server.stop(true);
	}
	await expect(verifyReturn(f.config, send)).rejects.toThrow();
});

test("a stalled authenticated channel cannot report a successful reply", async () => {
	using f = hostFixture();
	const c = channel("callback", f.link, f.config.callbackKey, join(f.root, "stall"));
	const server = await listen(c, async () => {
		await Bun.sleep(80);
		return { ok: true };
	});
	try {
		await expect(exchange(c, { op: "read" }, 20)).rejects.toThrow("unavailable");
	} finally {
		await server.stop();
	}
});
