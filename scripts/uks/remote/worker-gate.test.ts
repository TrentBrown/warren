import { expect, test } from "bun:test";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { instanceRelay, RELAY_REASONS } from "../../../src/core/wire.ts";
import { createRepos } from "../../../src/db/repos/index.ts";
import { withDb } from "../../../src/db/testing.ts";
import { RunEventBroker } from "../../../src/runs/events.ts";
import { podNameForRun } from "../../../src/runtime/k8s/pod-name.ts";
import { workerApi } from "../../../src/runtime/remote/client.ts";
import { RemoteWorker } from "../../../src/runtime/remote/controller.ts";
import { namespace } from "../../../src/runtime/remote/pod.ts";
import { binding, loadProfile, scope, workerConfig } from "../../../src/runtime/remote/profile.ts";
import { channel, listen } from "../../../src/runtime/remote/relay/channel.ts";
import { RelayGate, workerWindow } from "../../../src/runtime/remote/relay/gate.ts";
import { serviceConfig } from "../../../src/runtime/remote/relay/service.ts";
import { isolatedApi, workerOperations } from "../../../src/runtime/remote/relay/worker-api.ts";
import { receiveCallback } from "../../../src/runtime/remote/relay/worker-callback.ts";
import { ExternalApi, tlsFixture, values } from "../../synthetic-worker/test/external.ts";
import { doctor, hostFixture } from "./host-fixture.ts";
import { verifyApi } from "./verify-api.ts";

function setup(cloud = false, offset = 0) {
	const f = hostFixture();
	const { apiKey, callbackKey } = f.profile;
	const profile = {
		mode: "relay-worker",
		link: { ...f.link, access: "worker", cloud },
		apiKey,
		callbackKey,
		signingKey: f.direct.signingKey,
	};
	const config = workerConfig(profile, f.profilePath);
	const runId = config.contract.runId;
	const file = `${f.profilePath}.grant`;
	const at = Date.now() - offset;
	const hash = scope(config.link);
	function grant(changes: object = {}) {
		writeFileSync(
			file,
			JSON.stringify({ scope: hash, runId, issuedAt: at, until: at + 30000, ...changes }),
			{ mode: 0o600 },
		);
	}
	function checks(now = at, changes: object = {}) {
		writeFileSync(
			f.record,
			JSON.stringify({ scope: hash, checks: { ...f.good(now), ...changes } }),
			{ mode: 0o600 },
		);
	}
	return {
		f,
		config,
		profile,
		runId,
		at,
		file,
		grant,
		checks,
		[Symbol.dispose]: () => f[Symbol.dispose](),
	};
}
test("a protected grant and current isolation are independent conditions", () => {
	using t = setup();
	let now = t.at;
	const g = new RelayGate(t.config, () => now);
	const allowed = () => g.report(false, false).dispatch.allowed;
	t.grant();
	expect(allowed()).toBe(false);
	t.checks();
	expect(allowed()).toBe(true);
	for (const key of ["host", "overlay", "cluster", "api", "relay", "fixture"]) {
		t.checks(now, { [key]: { at: now, result: "failed" } });
		expect(allowed()).toBe(false);
	}
	t.checks(now, { callback: { at: now, result: "healthy" } });
	expect(allowed()).toBe(false);
	t.checks();
	for (const patch of [
		{ issuedAt: now + 1 },
		{ issuedAt: now - 1 },
		{ until: now + 30001 },
		{ until: now },
		{ scope: "other" },
		{ runId: "other" },
	]) {
		t.grant(patch);
		expect(allowed()).toBe(false);
	}
	t.grant();
	expect(g.report(true, false).dispatch.allowed).toBe(false);
	expect(g.report(false, true).dispatch.allowed).toBe(false);
	g.reserve();
	expect(g.deadline()).toBe(now + 30000);
	unlinkSync(t.file);
	expect(() => g.deadline()).toThrow();
	expect(g.canRecover()).toBe(true);
	t.grant();
	now += 30000;
	expect(allowed()).toBe(false);
	expect(() => g.deadline()).toThrow();
	expect(g.canRecover()).toBe(true);
	now += 270000;
	expect(g.canRecover()).toBe(false);
});
test("worker identity survives a new session but not a different signing key or contract", () => {
	using t = setup();
	const rotated = workerConfig(
		{ ...t.profile, link: { ...t.profile.link, session: crypto.randomUUID() } },
		t.f.profilePath,
	);
	expect(binding(rotated)).toBe(binding(t.config));
	expect(scope(rotated.link)).not.toBe(scope(t.config.link));
	expect(binding({ ...rotated, signingKey: "0".repeat(64) })).not.toBe(binding(t.config));
	expect(binding({ ...rotated, contract: { ...rotated.contract, base: "0".repeat(40) } })).not.toBe(
		binding(t.config),
	);
	const { link, apiKey } = t.profile;
	const api = { role: "api", link, apiKey, apiToken: t.f.direct.apiToken };
	expect(serviceConfig("api", JSON.stringify(api)).link.access).toBe("worker");
	expect(() =>
		serviceConfig("api", JSON.stringify({ ...api, signingKey: t.config.signingKey })),
	).toThrow();
	for (const profile of [
		{ ...t.profile, apiKey: t.profile.callbackKey },
		{ ...t.profile, link: t.f.link },
		{ ...t.profile, apiToken: "wrong" },
	]) {
		writeFileSync(t.f.profilePath, JSON.stringify(profile));
		expect(() => loadProfile(t.f.profilePath, true)).toThrow();
	}
	writeFileSync(t.f.profilePath, JSON.stringify(t.profile));
	expect(loadProfile(t.f.profilePath, true)).toEqual(t.config);
	expect(() => loadProfile(t.f.profilePath, false)).toThrow();
});
test("a short window locks admission, channel loss invalidates stale evidence and expiry stays distinct", () => {
	using t = setup();
	let now = t.at;
	const gate = new RelayGate(t.config, () => now);
	t.grant();
	t.checks();
	now++;
	gate.lost();
	const report = () => gate.report(false, false);
	expect(report().dispatch.allowed).toBe(false);
	expect(
		instanceRelay({ runtime: "local", authMode: "token", relay: report() }, now)?.paths.find(
			(p) => p.id === "api",
		)?.state,
	).toBe("failed");
	t.checks(++now);
	expect(report().dispatch.allowed).toBe(true);
	now = t.config.expiresAt - workerWindow;
	t.checks(now);
	t.grant({ issuedAt: now, until: now + 5000 });
	expect(report().dispatch.allowed).toBe(false);
	expect(gate.canRecover()).toBe(true);
	now = t.config.expiresAt;
	expect(gate.canRecover()).toBe(false);
	expect(report().paths.find((p) => p.id === "api")?.reason).toContain("expired");
});
for (const mode of ["withdraw", "lost response", "wrong UID"]) {
	test(`never recreate a reserved worker on ${mode}`, async () => {
		using t = setup();
		await using db = await withDb();
		const api = new ExternalApi();
		const c = channel("api", t.config.link, t.config.apiKey, join(t.f.root, "api"));
		const handler = workerOperations(t.config.link, api);
		const server = await listen(c, handler);
		const repos = createRepos(db.db);
		let now = t.at;
		const gate = new RelayGate(t.config, () => now);
		const client = isolatedApi(c, gate);
		const worker = new RemoteWorker(t.config, repos, new RunEventBroker(), client, undefined, gate);
		try {
			t.checks();
			t.grant();
			expect(await verifyApi(t.config.link, t.config.apiKey, c.path)).toContain("not found");
			const id = t.runId;
			if (mode === "withdraw") {
				const create = client.create;
				client.create = async (body) => {
					unlinkSync(t.file);
					return create(body);
				};
			}
			api.lostResponse = mode === "lost response";
			await worker.dispatch(id);
			expect(api.created).toBe(mode === "withdraw" ? 0 : 1);
			await expect(worker.dispatch(id)).rejects.toThrow();
			expect((await repos.runs.listAll()).length).toBe(1);
			if (mode === "wrong UID" && api.current?.metadata) api.current.metadata.uid = "replacement";
			t.checks(++now);
			await worker.tick();
			expect(api.removed).toBe(0);
			const owner = await repos.runs.require(id);
			if (mode === "withdraw") {
				expect(owner.state).toBe("failed");
				expect(owner.reapedAt).toBeTruthy();
				expect(await repos.runs.pendingWorker()).toBeFalsy();
				expect(await worker.availableId()).toBeUndefined();
			} else expect(owner.reapedAt).toBeNull();
			const token = values(api.current?.spec?.containers[0]).WARREN_API_TOKEN;
			if (token) {
				const request = { op: "create", token, deadline: now + 2000 };
				await expect(handler(request)).rejects.toThrow();
				await expect(handler({ ...request, body: {} })).rejects.toThrow();
				if (mode === "lost response") {
					const response = await receiveCallback(worker, { route: "inbox", token });
					expect(response).toEqual({ messages: [] });
				} else await expect(worker.callback(token, "inbox")).rejects.toThrow();
				expect(api.created).toBe(1);
			}
		} finally {
			await server.stop();
		}
	});
}

test("worker service refuses foreign inputs, overlong grants and a second create", async () => {
	using t = setup();
	const api = new ExternalApi();
	const worker = workerOperations(t.config.link, api);
	const create = {
		op: "create",
		token: `wrs1.${t.runId}.${"0".repeat(64)}`,
		deadline: Date.now() + 15000,
	};
	for (const bad of [
		{ ...create, deadline: 0 },
		{ ...create, deadline: Date.now() + 60000 },
		{ ...create, token: "bad" },
		{ ...create, pod: {} },
		{ op: "read", url: "other" },
		{ op: "remove", uid: "" },
		{ op: "exec" },
	]) {
		await expect(workerOperations(t.config.link, api)(bad)).rejects.toThrow();
	}
	expect(api.created + api.removed).toBe(0);
	await worker(create);
	await expect(worker(create)).rejects.toThrow();
	expect(api.created).toBe(1);
	expect(api.current?.spec?.containers[0]?.image).toBe(t.config.contract.worker);
	expect(await worker({ op: "read" })).toEqual({ present: true });
});

test("worker callback authentication requires a live matching run", async () => {
	using t = setup();
	await using db = await withDb();
	const api = new ExternalApi(),
		gate = new RelayGate(t.config, () => t.at);
	const worker = new RemoteWorker(
		t.config,
		createRepos(db.db),
		new RunEventBroker(),
		api,
		undefined,
		gate,
	);
	t.checks();
	t.grant();
	await expect(worker.callback("not-a-token", "inbox")).rejects.toThrow();
	await worker.dispatch(t.runId);
	const token = values(api.current?.spec?.containers[0]).WARREN_API_TOKEN;
	if (!token || !api.current) throw Error("No worker");
	await expect(worker.callback("wrong", "inbox")).rejects.toThrow();
	expect((await worker.status()).paths.find((p) => p.id === "callback")?.state).toBe("unverified");
	api.current.status = { phase: "Succeeded" };
	await expect(worker.callback(token, "inbox")).rejects.toThrow();
	expect((await worker.status()).paths.find((p) => p.id === "callback")?.state).toBe("unverified");
});

test("one replaced observation cannot erase a recorded disconnect", () => {
	using t = setup();
	let now = t.at;
	const gate = new RelayGate(t.config, () => now);
	t.grant();
	t.checks();
	gate.reserve();
	for (const key of ["api", "host", "relay", "overlay", "fixture", "cluster"]) {
		const before = now;
		t.checks(before, { [key]: { at: ++now, result: "lost" } });
		expect(gate.canRecover()).toBe(false);
		t.checks(before, { [key]: { at: ++now, result: "healthy" } });
		expect(gate.report(false, false).dispatch.allowed).toBe(false);
		expect(gate.canRecover()).toBe(false);
		expect(() => gate.deadline()).toThrow();
		t.checks(++now);
		expect(gate.canRecover()).toBe(true);
		expect(gate.deadline()).toBeGreaterThan(now);
	}
});
test("withdrawal during reservation remains distinguishable across restart and conflicting presence", async () => {
	using t = setup();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const api = new ExternalApi();
	let now = t.at;
	const start = () =>
		new RemoteWorker(
			t.config,
			repos,
			new RunEventBroker(),
			api,
			undefined,
			new RelayGate(t.config, () => now),
		);
	const worker = start();
	const insert = repos.runs.create.bind(repos.runs);
	repos.runs.create = async (...args) => {
		const row = await insert(...args);
		now += 30001;
		unlinkSync(t.f.record);
		return row;
	};
	t.checks();
	t.grant();
	const row = await worker.dispatch(t.runId);
	expect(api.created).toBe(0);
	expect(row.state).toBe("failed");
	expect(row.reapedAt).toBeNull();
	const recovery = start();
	t.checks(++now);
	api.current = { metadata: { uid: "unrelated" } };
	await recovery.tick();
	expect(await repos.runs.pendingWorker()).toBeTruthy();
	expect(api.removed).toBe(0);
	api.current = null;
	await recovery.tick();
	expect((await repos.runs.require(t.runId)).reapedAt).toBeTruthy();
	expect(api.created + api.removed).toBe(0);
});

test("the last observed loss still explains partial recovery to both readers", async () => {
	using t = setup(true);
	let now = t.at;
	const gate = new RelayGate(t.config, () => now);
	const cloud = { at: now, result: "healthy" };
	t.grant();
	t.checks(now, { cloud });
	expect(gate.report(false, false).dispatch.allowed).toBe(true);
	t.checks(t.at, { cloud, api: { at: ++now, result: "lost" } });
	expect(gate.canRecover()).toBe(false);
	const cutoff = now;
	t.checks(t.at, { cloud, api: { at: ++now, result: "healthy" } });
	const relay = gate.report(false, false);
	const facts = { runtime: "local", authMode: "token", relay };
	expect(instanceRelay(facts, now)?.dispatch.allowed).toBe(false);
	expect(instanceRelay(facts, now)?.paths.find((p) => p.id === "cloud")?.state).toBe("healthy");
	expect(instanceRelay(facts, now)?.paths.find((p) => p.id === "host")?.state).toBe("stale");
	for (const lastLossAt of [cutoff + 1, now + 1, 0, null, {}, false, "private", 1.5]) {
		expect(instanceRelay({ ...facts, relay: { ...relay, lastLossAt } }, now)).toBeUndefined();
	}
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json(facts) });
	try {
		const result = await doctor(t.f.root, server.url.origin, "fixture", "pretty");
		expect(result.code).toBe(1);
		for (const text of [
			"Dispatch locked",
			"Kubernetes API · healthy",
			"UpCloud account · healthy",
			"Host isolation · stale",
		])
			expect(result.out).toContain(text);
	} finally {
		await server.stop(true);
	}
	t.checks(++now, { cloud });
	expect(gate.canRecover()).toBe(true);
	expect(gate.report(false, false).dispatch.allowed).toBe(true);
});
for (const delivered of [true, false]) {
	test(`service deadline releases only authenticated first withholding, delivered=${delivered}`, async () => {
		using t = setup(false, 30001);
		await using db = await withDb();
		const api = new ExternalApi();
		const repos = createRepos(db.db);
		const c = channel("api", t.config.link, t.config.apiKey, join(t.f.root, "deadline"));
		let now = t.at;
		const gate = new RelayGate(t.config, () => now);
		const worker = new RemoteWorker(
			t.config,
			repos,
			new RunEventBroker(),
			isolatedApi(c, gate),
			undefined,
			gate,
		);
		const handler = workerOperations(t.config.link, api);
		let attempted: unknown;
		const server = await listen(c, async (request) => {
			if ((request as { op?: string }).op !== "create") return handler(request);
			attempted = request;
			const answer = await handler(request);
			if (!delivered) throw Error("Lost reply");
			return answer;
		});
		try {
			t.checks();
			t.grant();
			const row = await worker.dispatch(t.runId);
			expect(attempted).toBeTruthy();
			expect(api.created).toBe(0);
			await expect(handler(attempted)).rejects.toThrow();
			t.checks(++now);
			await worker.tick();
			expect(!!(await repos.runs.require(t.runId)).reapedAt).toBe(delivered);
			expect(row.state).toBe(delivered ? "failed" : "queued");
			expect(api.created + api.removed).toBe(0);
		} finally {
			await server.stop();
		}
	});
}

for (const reason of ["rate limit", "null UID", "invalid UID", "empty containers"]) {
	test(`named API ${reason} blocks only the API until a fresh successful check`, async () => {
		using t = setup();
		const tls = tlsFixture(t.f.root);
		const name = podNameForRun(t.runId);
		let limited = true;
		const server = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			tls,
			fetch() {
				if (limited && reason === "rate limit")
					return new Response("private diagnostic", { status: 429 });
				if (limited)
					return Response.json({
						apiVersion: "v1",
						kind: "Pod",
						metadata: {
							name,
							namespace,
							uid: reason === "null UID" ? null : reason === "invalid UID" ? "x/y" : "valid",
						},
						spec: { containers: reason === "empty containers" ? [] : [{ name: "agent" }] },
					});
				return Response.json(
					{
						apiVersion: "v1",
						kind: "Status",
						status: "Failure",
						code: 404,
						reason: "NotFound",
						details: { kind: "pods", name },
					},
					{ status: 404 },
				);
			},
		});
		let now = t.at;
		const gate = new RelayGate(t.config, () => now);
		const c = channel("api", t.config.link, t.config.apiKey, join(t.f.root, "rate"));
		const api = workerApi({
			...t.f.direct,
			apiIp: "127.0.0.1",
			apiPort: Number(server.url.port),
			apiCa: tls.cert,
		});
		const listener = await listen(c, workerOperations(t.config.link, api));
		const client = isolatedApi(c, gate);
		const report = () => gate.report(false, false);
		try {
			t.grant();
			t.checks();
			now++;
			await expect(client.read()).rejects.toThrow();
			expect(report().paths.find((p) => p.id === "api")?.reason).toBe(RELAY_REASONS.failed);
			expect(report().paths.find((p) => p.id === "api")?.lastSuccess).toBe(t.at);
			expect(report().paths.find((p) => p.id === "host")?.state).toBe("healthy");
			expect(report().lastLossAt).toBeUndefined();
			expect(
				instanceRelay({ runtime: "local", authMode: "token", relay: report() }, now)?.dispatch
					.allowed,
			).toBe(false);
			expect(gate.canRecover()).toBe(false);
			t.checks(t.at, { api: { at: now, result: "healthy" } });
			expect(gate.canRecover()).toBe(false);
			await expect(verifyApi(t.config.link, t.config.apiKey, c.path)).rejects.toThrow();
			await expect(client.read()).rejects.toThrow();
			limited = false;
			expect(await verifyApi(t.config.link, t.config.apiKey, c.path)).toContain("not found");
			t.checks(t.at, { api: { at: ++now, result: "healthy" } });
			expect(gate.canRecover()).toBe(true);
			expect(report().dispatch.allowed).toBe(true);
		} finally {
			await listener.stop();
			server.stop(true);
		}
		now++;
		await expect(client.read()).rejects.toThrow();
		expect(report().lastLossAt).toBe(now);
		expect(report().paths.find((p) => p.id === "host")?.state).toBe("stale");
		expect(gate.canRecover()).toBe(false);
	});
}
