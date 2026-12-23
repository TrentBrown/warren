import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { createRepos } from "../../../src/db/repos/index.ts";
import { withDb } from "../../../src/db/testing.ts";
import { FakeProvider } from "../../../src/runtime/fake/fake-provider.ts";
import { RemoteWorker } from "../../../src/runtime/remote/controller.ts";
import { scope, workerConfig } from "../../../src/runtime/remote/profile.ts";
import { RelayGate } from "../../../src/runtime/remote/relay/gate.ts";
import { bearerAuth } from "../../../src/server/auth.ts";
import { depsFor, silentLogger, tcpUrl } from "../../../src/server/handlers/runs.test-helpers.ts";
import { startServer } from "../../../src/server/server.ts";
import { ExternalApi } from "../../synthetic-worker/test/external.ts";
import { doctor, hostFixture } from "./host-fixture.ts";

test("actual operator instance, doctor and POST agree and reject a mismatching boot provider", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const provider = new FakeProvider();
	const deps = await depsFor(repos, provider);
	const { apiKey, callbackKey } = f.profile;
	const config = workerConfig(
		{
			mode: "relay-worker",
			apiKey,
			callbackKey,
			signingKey: f.direct.signingKey,
			link: { ...f.link, access: "worker" },
		},
		f.profilePath,
	);
	const api = new ExternalApi();
	const worker = new RemoteWorker(
		config,
		repos,
		deps.broker,
		api,
		undefined,
		new RelayGate(config),
	);
	const secret = crypto.randomUUID();
	const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
	const server = startServer(
		{ ...deps, remoteWorker: worker },
		{
			transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
			logger: silentLogger,
			auth: bearerAuth(secret),
		},
	);
	const url = tcpUrl(server);
	const runId = config.contract.runId;
	const facts = () => fetch(`${url}/instance`, { headers }).then((r) => r.json());
	const post = () =>
		fetch(`${url}/runs`, {
			method: "POST",
			headers,
			body: JSON.stringify({ placement: "kubernetes", runId }),
		});
	const hash = scope(config.link);
	try {
		const issuedAt = Date.now();
		writeFileSync(f.record, JSON.stringify({ scope: hash, checks: f.good() }), { mode: 0o600 });
		writeFileSync(
			`${f.profilePath}.grant`,
			JSON.stringify({ scope: hash, runId, issuedAt, until: issuedAt + 30000 }),
			{ mode: 0o600 },
		);
		Object.defineProperty(provider, "kind", { value: "docker", configurable: true });
		expect(await facts()).not.toHaveProperty("remoteFixture");
		expect((await post()).status).toBe(400);
		Object.defineProperty(provider, "kind", { value: "local" });
		expect(await facts()).toMatchObject({
			remoteFixture: runId,
			relay: { dispatch: { allowed: true } },
		});
		const report = await doctor(f.root, url, secret);
		expect(report.code).toBe(0);
		for (const x of [secret, apiKey, callbackKey, config.signingKey, f.root])
			expect(report.out + report.err).not.toContain(x);
		expect(api.created).toBe(0);
		expect((await post()).status).toBe(201);
		expect((await facts()).relay.dispatch.allowed).toBe(false);
		expect((await post()).status).toBe(400);
		expect(api.created).toBe(1);
	} finally {
		await server.stop();
		await deps.bridges.stopAll();
	}
});
