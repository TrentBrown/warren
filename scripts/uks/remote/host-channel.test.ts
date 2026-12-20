import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { podNameForRun } from "../../../src/runtime/k8s/pod-name.ts";
import { namedPodReader } from "../../../src/runtime/remote/client.ts";
import { namespace } from "../../../src/runtime/remote/pod.ts";
import { loadProfile } from "../../../src/runtime/remote/profile.ts";
import { operations } from "../../../src/runtime/remote/relay/api.ts";
import { channel, exchange, listen } from "../../../src/runtime/remote/relay/channel.ts";
import { serviceConfig } from "../../../src/runtime/remote/relay/service.ts";
import { ExternalApi, tlsFixture } from "../../synthetic-worker/test/external.ts";
import { hostFixture } from "./host-fixture.ts";
import { verifyApi } from "./verify-api.ts";

test("rejects mixed identities and preserves direct profiles on the relay port", () => {
	using f = hostFixture();
	const { link, apiKey, callbackKey } = f.profile;
	const api = { role: "api" as const, link, apiKey, apiToken: f.direct.apiToken };
	const callback = { role: "callback" as const, link, callbackKey, ...f.callback };
	const load = (input: unknown) => {
		writeFileSync(f.profilePath, JSON.stringify(input));
		return loadProfile(f.profilePath, true);
	};
	expect(load(f.direct)).toEqual(f.direct);
	expect(load(f.profile)).toEqual(f.config);
	for (const config of [
		{ ...f.profile, apiKey: callbackKey },
		{ ...f.profile, diagnosticKey: callbackKey },
		{ ...f.profile, signingKey: f.direct.signingKey },
		{ ...f.profile, admit: true },
		{ ...f.profile, link: { ...link, access: "fixture" } },
		{ ...f.profile, apiToken: api.apiToken },
		{ ...f.profile, ...f.callback },
		{ ...f.direct, mode: "relay" },
	])
		expect(() => load(config)).toThrow("Invalid");
	for (const config of [api, callback]) {
		expect(serviceConfig(config.role, JSON.stringify(config))).toEqual(config);
		expect(() => serviceConfig(config.role, JSON.stringify({ ...api, ...callback }))).toThrow();
		expect(() =>
			serviceConfig(
				config.role,
				JSON.stringify({ ...config, diagnosticKey: f.profile.diagnosticKey }),
			),
		).toThrow();
	}
	expect(() => serviceConfig("api", JSON.stringify(callback))).toThrow();
	expect(() =>
		serviceConfig("callback", JSON.stringify({ ...callback, cert: f.direct.apiCa })),
	).toThrow();
});

test("requires matching authenticated peer, purpose, session and bounded operation", async () => {
	using f = hostFixture();
	const c = channel("api", f.link, f.config.apiKey, join(f.root, "a"));
	const seen: unknown[] = [];
	const listener = await listen(c, async (input) => {
		seen.push(input);
		return { ok: true };
	});
	try {
		expect(await exchange(c, { op: "read" })).toEqual({ ok: true });
		for (const wrong of [
			{ ...c, key: f.config.callbackKey },
			channel("callback", f.link, c.key, c.path),
			channel("api", { ...f.link, session: crypto.randomUUID() }, c.key, c.path),
		]) {
			await expect(exchange(wrong, { op: "read" })).rejects.toThrow("unavailable");
		}
		await expect(exchange(c, "x".repeat(40001))).rejects.toThrow("unavailable");
		expect(seen).toEqual([{ op: "read" }]);
	} finally {
		await listener.stop();
	}
	await expect(exchange(c, {})).rejects.toThrow("unavailable");
});

test("restricts the API to the configured name, role, deadline and operation", async () => {
	using f = hostFixture();
	const api = new ExternalApi();
	const read = operations({ ...f.link, access: "read" }, api);
	expect(await read({ op: "read" })).toEqual({ present: false });
	const create = {
		op: "create",
		token: `wrs1.${f.link.contract.runId}.${"a".repeat(64)}`,
		deadline: Date.now() + 20000,
	};
	for (const request of [
		create,
		{ op: "logs" },
		{ op: "metrics" },
		{ op: "remove", uid: "original" },
	])
		await expect(read(request)).rejects.toThrow();
	const work = operations(f.link, api);
	for (const request of [
		{ op: "read", url: "private" },
		{ op: "exec" },
		{ op: "remove" },
		{ ...create, token: "bad" },
		{ ...create, deadline: 1 },
		{ ...create, pod: {} },
	])
		await expect(work(request)).rejects.toThrow();
	await expect(operations({ ...f.link, expiresAt: 1 }, api)({ op: "read" })).rejects.toThrow();
	expect(api.created + api.removed).toBe(0);
});

test("a signed operation cannot be reused on a second connection", async () => {
	using f = hostFixture();
	const c = channel("api", f.link, f.config.apiKey, join(f.root, "replay"));
	let accepted = 0;
	const listener = await listen(c, async () => ++accepted);
	try {
		const client = "a".repeat(64);
		let frame = "";
		for (let attempt = 0; attempt < 2; attempt++) {
			const socket = connect(c.path);
			const closed = once(socket, "close");
			socket.write(`${client}\n`);
			const [hello] = await once(socket, "data");
			const server = JSON.parse(hello.toString().slice(64));
			const data = JSON.stringify({ op: "read" });
			const mac = createHmac("sha256", Buffer.from(c.key, "hex"))
				.update(JSON.stringify([c.context, "request", client + server, data]))
				.digest("hex");
			frame ||= `${mac + data}\n`;
			socket.write(frame);
			await closed;
			expect(accepted).toBe(1);
		}
	} finally {
		await listener.stop();
	}
});

test("the independent preflight reads the one configured name before a worker exists", async () => {
	using f = hostFixture();
	const link = { ...f.link, access: "read" as const };
	const c = channel("api", link, f.config.apiKey, join(f.root, "check"));
	const api = new ExternalApi();
	const listener = await listen(c, operations(link, api));
	try {
		expect(await verifyApi(link, c.key, c.path)).toContain("not found");
		await expect(verifyApi(link, f.config.callbackKey, c.path)).rejects.toThrow();
		api.outage = true;
		await expect(verifyApi(link, c.key, c.path)).rejects.toThrow();
		expect(api.created + api.removed).toBe(0);
	} finally {
		await listener.stop();
	}
});

test("the named TLS read projects only matching presence and holds ambiguous replies", async () => {
	using f = hostFixture();
	const tls = tlsFixture(f.root);
	const name = podNameForRun(f.link.contract.runId);
	const pod = {
		apiVersion: "v1",
		kind: "Pod",
		metadata: { name, namespace, uid: "held" },
		spec: { private: "sensitive" },
	};
	let body = JSON.stringify(pod);
	let status = 200;
	let calls = 0;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		tls,
		fetch(req) {
			calls++;
			expect(req.method).toBe("GET");
			expect(new URL(req.url).pathname).toBe(`/api/v1/namespaces/${namespace}/pods/${name}`);
			expect(req.headers.get("authorization")).toBe(`Bearer ${f.direct.apiToken}`);
			return new Response(body, { status });
		},
	});
	try {
		const reader = namedPodReader({
			...f.direct,
			apiIp: "127.0.0.1",
			apiPort: Number(server.url.port),
			apiCa: tls.cert,
		});
		const read = operations(f.link, reader);
		expect(await read({ op: "read" })).toEqual({ present: true });
		expect(calls).toBe(1);
		const missing = {
			apiVersion: "v1",
			kind: "Status",
			status: "Failure",
			code: 404,
			reason: "NotFound",
			details: { kind: "pods", name },
		};
		const invalid = [
			[200, JSON.stringify({ ...missing, ...pod })],
			[200, JSON.stringify({ ...pod, code: 404, reason: "NotFound" })],
			[200, JSON.stringify({ ...pod, status: "Failure" })],
			[200, JSON.stringify({ ...pod, status: [] })],
			[200, JSON.stringify({ ...pod, spec: "invalid" })],
			[404, JSON.stringify({ ...missing, metadata: pod.metadata })],
			[201, JSON.stringify(pod)],
			[302, ""],
			[403, "denied"],
			[404, "{}"],
			[404, JSON.stringify({ ...missing, details: { kind: "pods", name: "unrelated" } })],
			[200, JSON.stringify({ ...pod, metadata: { ...pod.metadata, namespace: "other" } })],
			[200, JSON.stringify({ ...pod, metadata: { ...pod.metadata, uid: null } })],
			[200, JSON.stringify(pod).replace('"kind"', '"kind":"invalid","kind"')],
			[200, "x".repeat(262145)],
		] as const;
		for (const [code, text] of invalid) {
			status = code;
			body = text;
			await expect(read({ op: "read" })).rejects.toThrow();
		}
		status = 404;
		body = JSON.stringify(missing);
		expect(await read({ op: "read" })).toEqual({ present: false });
		expect(calls).toBe(invalid.length + 2);
	} finally {
		await server.stop(true);
	}
});
