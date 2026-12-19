import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "../../src/db/client.ts";
import { createRepos, type Repos } from "../../src/db/repos/index.ts";
import { FakeProvider } from "../../src/runtime/fake/fake-provider.ts";
import { RemoteWorker } from "../../src/runtime/remote/controller.ts";
import { secureRequest } from "../../src/runtime/remote/https.ts";
import { bearerAuth, runScopedAuth } from "../../src/server/auth.ts";
import { depsFor, silentLogger, tcpUrl } from "../../src/server/handlers/runs.test-helpers.ts";
import { callbacks } from "../../src/server/main/remote-worker.ts";
import { startServer } from "../../src/server/server.ts";
import { createGitFixture } from "../../src/workspace/git/test-fixture.ts";
import { ExternalApi, ExternalPod, testConfig, tlsFixture, values } from "./test/external.ts";

const transport = { kind: "tcp" as const, hostname: "127.0.0.1", port: 0 };
async function post(url: string, token: string, body: unknown) {
	return fetch(url, {
		method: "POST",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}
async function localRun(
	repos: Repos,
	provider: FakeProvider,
	pod: ExternalPod,
	path: string,
	url: string,
) {
	const project = await repos.projects.create({
		gitUrl: pod.origin,
		localPath: path,
		defaultBranch: "main",
	});
	const name = "local-fixture";
	await repos.agents.upsert({
		name,
		renderedJson: {
			name,
			version: 1,
			sections: { system: "fixture" },
			resolvedFrom: [],
			frontmatter: {},
		},
	});
	const response = await post(url, pod.secret, {
		agent: name,
		project: project.id,
		prompt: "local",
	});
	if (response.status !== 201) throw new Error(await response.text());
	expect(provider.calls.some((c) => c.path === "/sandboxes")).toBe(true);
}
async function progress(api: ExternalApi) {
	const deadline = Date.now() + 6000;
	while (!api.output.some((line) => line.includes("synthetic started"))) {
		if (Date.now() > deadline) throw new Error("missing progress");
		await Bun.sleep(20);
	}
}
const progressCounts = { wait: 1, failure: 1, success: 2 };
const states = { wait: "cancelled", success: "succeeded", failure: "failed" } as const;
async function run(mode: keyof typeof states) {
	const fixture = await createGitFixture();
	const pod = new ExternalPod(fixture.root, crypto.randomUUID(), "SIGTERM");
	const db = await openDatabase({ path: ":memory:" });
	const repos = createRepos(db);
	const provider = new FakeProvider();
	const deps = await depsFor(repos, provider);
	const tls = tlsFixture(fixture.root);
	const config = testConfig();
	config.contract.callbackCa = tls.cert;
	const api = new ExternalApi();
	const id = config.contract.runId;
	let remoteWorker = new RemoteWorker(config, repos, deps.broker, api);
	const server = startServer(
		{ ...deps, remoteWorker },
		{ transport, logger: silentLogger, auth: runScopedAuth(bearerAuth(pod.secret), pod.secret) },
	);
	const url = `${tcpUrl(server)}/runs`;
	const statuses: number[] = [];
	const callback = Bun.serve({
		...transport,
		tls,
		async fetch(request) {
			const response = await callbacks(remoteWorker)(request);
			if (request.method === "POST") statuses.push(response.status);
			return response;
		},
	});
	try {
		await pod.prepare(fixture.path, mode);
		config.contract.base = (await pod.git(pod.origin, "rev-parse", "main")).trim();
		const get = async (path: string) => {
			const response = await fetch(tcpUrl(server) + path, {
				headers: { authorization: `Bearer ${pod.secret}` },
			});
			expect(response.status).toBe(200);
			return response.json();
		};
		expect(await get("/instance")).toMatchObject({ remoteFixture: id });
		const body = { placement: "kubernetes", runId: id };
		expect((await post(url, pod.secret, { ...body, prompt: "not allowed" })).status).toBe(400);
		config.admit = false;
		expect(await get("/instance")).not.toHaveProperty("remoteFixture");
		expect((await post(url, pod.secret, body)).status).toBe(400);
		config.admit = true;
		expect((await post(url, pod.secret, { ...body, runId: "unauthorized" })).status).toBe(400);
		expect(api.created).toBe(0);
		expect(await repos.runs.listAll()).toHaveLength(0);
		const submitted = await Promise.all([post(url, pod.secret, body), post(url, pod.secret, body)]);
		expect(submitted.map((r) => r.status)).toEqual([201, 201]);
		expect(api.created).toBe(1);
		expect(await repos.runs.listAll()).toHaveLength(1);
		expect(provider.calls).toHaveLength(0);
		const steer = await post(`${url}/${id}/steer`, pod.secret, {
			body: "expand",
			kind: "scope-change",
		});
		expect(steer.status).toBe(400);
		expect(await repos.steers.countByRun(id)).toBe(0);
		expect(await get("/runs")).toMatchObject({
			runs: [{ id, runtimeBackend: "k8s", remoteFixture: true, projectId: null }],
		});
		const spec = api.current;
		if (!spec) throw new Error("no worker");
		const token = values(spec.spec?.containers[0]).WARREN_API_TOKEN ?? "";
		expect((await fetch(url, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
		const endpoint = `https://127.0.0.1:${callback.port}`;
		for (const path of [
			"/",
			"/runs",
			"/instance",
			"/runs/other/inbox",
			`/runs/${id}/git-credential`,
		]) {
			expect((await secureRequest(endpoint + path, tls.cert, token, "GET")).status).toBe(403);
		}
		expect(
			(await secureRequest(`${endpoint}/runs/${id}/inbox`, tls.cert, pod.secret, "GET")).status,
		).toBe(403);
		spec.status = { phase: "Pending" };
		await remoteWorker.tick();
		spec.status = { phase: "Running" };
		const worker = await pod.launch(spec, endpoint);
		const captured = pod.capture(worker, api);
		if (mode === "wait") {
			await progress(api);
			await remoteWorker.tick();
			await localRun(repos, provider, pod, fixture.path, url);
			expect((await post(`${url}/${id}/cancel`, pod.secret, {})).status).toBe(200);
			expect(api.removed).toBe(1);
			worker.kill("SIGTERM");
		}
		const code = await worker.exited;
		await captured;
		if (mode !== "wait" && code !== (mode === "success" ? 0 : 42))
			throw new Error(await pod.errors[0]);
		// A short worker may finish before the first timer tick. Its progress must
		// already be available when terminal readers observe EOF.
		const detail = await get(`/runs/${id}`);
		const failureReason = mode === "failure" ? "crashed" : null;
		expect(detail).toMatchObject({
			run: {
				remoteFixture: true,
				runtimeBackend: "k8s",
				state: states[mode],
				failureReason,
				workerUsage: { memory: "43Mi" },
				workerPhase: "Running",
			},
		});
		const atEnd = await repos.events.listByRun(id);
		expect(atEnd.filter((e) => e.kind === "text")).toHaveLength(progressCounts[mode]);
		if (api.current) api.current.status = { phase: code === 0 ? "Succeeded" : "Failed" };
		remoteWorker = new RemoteWorker({ ...config, admit: undefined }, repos, deps.broker, api);
		await remoteWorker.tick();
		await remoteWorker.tick();
		const row = await repos.runs.require(id);
		expect(row.state).toBe(states[mode]);
		expect(row.failureReason).toBe(failureReason);
		expect(row.reapedAt).toBeTruthy();
		expect(await get(`/runs/${id}`)).toMatchObject({
			run: { workerPhase: "removed", reapedAt: row.reapedAt, failureReason },
		});
		expect(api.removed).toBe(1);
		expect(statuses.filter((s) => s === 200)).toHaveLength(mode === "wait" ? 0 : 1);
		const history = await repos.events.listByRun(id);
		expect(history.filter((e) => e.kind === "text")).toHaveLength(progressCounts[mode]);
		expect(JSON.stringify(history)).toContain("43Mi");
		expect(JSON.stringify(history)).not.toContain(token);
		expect((await post(url, pod.secret, { cloneFromRunId: id })).status).toBe(400);
		rmSync(join(fixture.root, "workspace"), { recursive: true });
		const verify = Bun.spawnSync(
			[
				"bash",
				"deploy/upcloud/dev/verify-receipt.sh",
				pod.origin,
				id,
				row.branch ?? "",
				config.contract.base,
			],
			{ env: pod.env },
		);
		expect(verify.exitCode === 0).toBe(mode === "success");
	} finally {
		await pod.stop();
		await callback.stop(true);
		await server.stop();
		await deps.bridges.stopAll();
		await db.close();
		fixture.cleanup();
	}
}
for (const mode of ["success", "failure", "wait"] as const)
	test(`runs isolated remote worker through private TLS: ${mode}`, () => run(mode), 30000);
