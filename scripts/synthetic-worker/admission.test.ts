import { expect, test } from "bun:test";
import { createRepos } from "../../src/db/repos/index.ts";
import { withDb } from "../../src/db/testing.ts";
import { FakeProvider } from "../../src/runtime/fake/fake-provider.ts";
import { RemoteWorker } from "../../src/runtime/remote/controller.ts";
import { bearerAuth } from "../../src/server/auth.ts";
import { depsFor, silentLogger, tcpUrl } from "../../src/server/handlers/runs.test-helpers.ts";
import { startServer } from "../../src/server/server.ts";
import { ExternalApi, testConfig } from "./test/external.ts";

test("offer only a replay or a grant with no outstanding owner", async () => {
	const handle = await withDb();
	const repos = createRepos(handle.db);
	const deps = await depsFor(repos, new FakeProvider());
	const api = new ExternalApi();
	const owner = new RemoteWorker(testConfig(), repos, deps.broker, api);
	const next = testConfig();
	const remoteWorker = new RemoteWorker(next, repos, deps.broker, api);
	const token = crypto.randomUUID();
	const server = startServer(
		{ ...deps, remoteWorker },
		{
			transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
			logger: silentLogger,
			auth: bearerAuth(token),
		},
	);
	const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
	const facts = async () => {
		const response = await fetch(`${tcpUrl(server)}/instance`, { headers });
		expect(response.status).toBe(200);
		return response.json();
	};
	const runId = remoteWorker.id;
	const submit = () =>
		fetch(`${tcpUrl(server)}/runs`, {
			method: "POST",
			headers,
			body: JSON.stringify({ placement: "kubernetes", runId }),
		});
	try {
		await owner.dispatch(owner.id);
		expect(await facts()).not.toHaveProperty("remoteFixture");
		expect((await submit()).status).toBe(409);
		await owner.cancel(owner.id);
		// A requested deletion still leaves a durable owner until the next observation.
		expect((await repos.runs.require(owner.id)).reapedAt).toBeNull();
		expect(await facts()).not.toHaveProperty("remoteFixture");
		expect((await submit()).status).toBe(409);
		expect(api.created).toBe(1);
		await owner.tick();
		next.contract.runId = owner.id;
		expect(await facts()).not.toHaveProperty("remoteFixture");
		expect((await submit()).status).toBe(400);
		next.contract.runId = runId;
		expect(await facts()).toMatchObject({ remoteFixture: runId });
		expect((await submit()).status).toBe(201);
		expect(await facts()).toMatchObject({ remoteFixture: runId });
		expect((await submit()).status).toBe(201);
		expect(api.created).toBe(2);
		next.apiIp = "10.0.0.9";
		expect(await facts()).not.toHaveProperty("remoteFixture");
		expect((await submit()).status).toBe(409);
		expect(api.created).toBe(2);
	} finally {
		await server.stop();
		await handle.close();
	}
});

test("a direct status read overlapping insertion does not grant the replay", async () => {
	await using handle = await withDb();
	const repos = createRepos(handle.db);
	const deps = await depsFor(repos, new FakeProvider());
	const api = new ExternalApi();
	const worker = new RemoteWorker(testConfig(), repos, deps.broker, api);
	const get = repos.runs.get.bind(repos.runs);
	// Hold the first negative lookup until a concurrent creation commits.
	let inserted = false;
	repos.runs.get = async (id) => {
		const row = await get(id);
		if (id === worker.id && !row && !inserted) {
			inserted = true;
			await worker.dispatch(id);
		}
		return row;
	};
	const status = await worker.status();
	expect(inserted).toBe(true);
	expect(status.dispatch.allowed).toBe(false);
	expect(await worker.availableId()).toBe(worker.id);
	expect((await worker.dispatch(worker.id)).id).toBe(worker.id);
	expect(api.created).toBe(1);
});
