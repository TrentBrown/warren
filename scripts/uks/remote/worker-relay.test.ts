import { expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRepos } from "../../../src/db/repos/index.ts";
import { withDb } from "../../../src/db/testing.ts";
import { RunEventBroker } from "../../../src/runs/events.ts";
import { LifecycleStreamBroker } from "../../../src/runs/lifecycle-stream.ts";
import { scope, workerConfig } from "../../../src/runtime/remote/profile.ts";
import { channel, listen } from "../../../src/runtime/remote/relay/channel.ts";
import { workerOperations } from "../../../src/runtime/remote/relay/worker-api.ts";
import { workerProxy } from "../../../src/runtime/remote/relay/worker-callback.ts";
import { startRemote } from "../../../src/server/main/remote-worker.ts";
import { createGitFixture } from "../../../src/workspace/git/test-fixture.ts";
import { ExternalApi, ExternalPod, tlsFixture } from "../../synthetic-worker/test/external.ts";
import { hostFixture } from "./host-fixture.ts";

test(
	"one isolated worker returns a verified receipt and reconciles after restart",
	() => exercise("original"),
	30000,
);
if (process.platform === "linux") {
	test(
		"finish the interactive stage before the fixture and its authenticated receipt",
		() => exercise("interactive"),
		30000,
	);
	test(
		"fail an interrupted interactive stage without the fixture or callback",
		() => exercise("failure"),
		30000,
	);
}
async function exercise(mode: "original" | "interactive" | "failure") {
	using f = hostFixture();
	await using db = await withDb();
	const fixture = await createGitFixture();
	const pod = new ExternalPod(fixture.root, crypto.randomUUID(), "SIGTERM");
	const repos = createRepos(db.db),
		broker = new RunEventBroker();
	const tls = tlsFixture(fixture.root);
	await pod.prepare(fixture.path, "success\n");
	const { apiKey, callbackKey } = f.profile;
	const base = (await pod.git(pod.origin, "rev-parse", "main")).trim();
	const contract = {
		...f.link.contract,
		base,
		callbackCa: tls.cert,
		...(mode === "original"
			? {}
			: {
					pullSecret: "worker-pull-a",
					interactive: {
						proxyIp: "10.0.0.10",
						image: `example.invalid/warren-interactive@sha256:${"4".repeat(64)}`,
					},
				}),
	};
	const config = workerConfig(
		{
			mode: "relay-worker",
			link: { ...f.link, contract, access: "worker" },
			apiKey,
			callbackKey,
			signingKey: f.direct.signingKey,
		},
		f.profilePath,
	);
	const id = contract.runId;
	const api = new ExternalApi();
	const socket = join(f.root, "api"),
		back = join(f.root, "callback");
	const service = await listen(
		channel("api", config.link, apiKey, socket),
		workerOperations(config.link, api),
	);
	const proxy = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		tls,
		maxRequestBodySize: 32768,
		fetch: workerProxy(id, channel("callback", config.link, callbackKey, back), config.expiresAt),
	});
	const start = () =>
		startRemote(
			config,
			repos,
			broker,
			{ warn: () => {} },
			new LifecycleStreamBroker(),
			back,
			socket,
		);
	const grant = `${f.profilePath}.grant`;
	const issue = () =>
		writeFileSync(f.record, JSON.stringify({ scope: scope(config.link), checks: f.good() }), {
			mode: 0o600,
		});
	let host = await start();
	try {
		const worker = host?.worker;
		if (!worker) throw Error("worker unavailable");
		issue();
		expect(await worker.availableId()).toBeUndefined();
		await expect(worker.dispatch(id)).rejects.toThrow();
		expect(await repos.runs.get(id)).toBeNull();
		const issuedAt = Date.now();
		writeFileSync(
			grant,
			JSON.stringify({ scope: scope(config.link), runId: id, issuedAt, until: issuedAt + 30000 }),
			{ mode: 0o600 },
		);
		expect(await worker.availableId()).toBe(id);
		const attempts = await Promise.allSettled([worker.dispatch(id), worker.dispatch(id)]);
		expect(attempts.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
		expect(api.created).toBe(1);
		rmSync(grant);
		expect((await worker.status()).paths.find((p) => p.id === "callback")?.state).toBe(
			"unverified",
		);
		const spec = api.current;
		if (!spec) throw Error("No Pod");
		expect((await repos.runs.require(id)).agentName).toBe(
			mode === "original" ? "warren-synthetic" : "warren-interactive",
		);
		expect(spec.spec?.initContainers?.length).toBe(mode === "original" ? 1 : 2);
		const launch = () =>
			pod.launch(spec, `https://127.0.0.1:${proxy.port}`, () => {
				expect(spec.spec?.initContainers?.[1]?.image).toBe(contract.interactive?.image);
				const proof = Bun.spawnSync(
					[
						"python3",
						"-IB",
						"scripts/uks/interactive/test_session.py",
						"stage",
						id,
						mode === "failure" ? "fail" : id,
					],
					{ timeout: 12000 },
				);
				expect(proof.exitCode).toBe(mode === "failure" ? 1 : 0);
				expect(proof.stderr.length + proof.stdout.length).toBe(0);
				return proof.exitCode === 0;
			});
		if (mode === "failure") {
			await expect(launch()).rejects.toThrow("Interactive init failed");
			spec.status = { phase: "Failed" };
			await worker.tick();
			await worker.tick();
			expect((await repos.runs.require(id)).state).toBe("failed");
			expect(pod.workers).toHaveLength(0);
			expect(api.removed).toBe(1);
			expect(
				(await repos.events.listByRun(id)).filter((e) => e.kind === "worker.result"),
			).toHaveLength(0);
			return;
		}
		const child = await launch();
		const capture = pod.capture(child, api);
		expect(await child.exited).toBe(0);
		await capture;
		expect((await worker.status()).paths.find((p) => p.id === "callback")?.state).toBe("healthy");
		expect((await repos.runs.require(id)).state).toBe("succeeded");
		const events = await repos.events.listByRun(id);
		expect(events.filter((e) => e.kind === "text")).toHaveLength(2);
		expect(events.filter((e) => e.kind === "worker.result")).toHaveLength(1);
		await host?.stop();
		host = undefined;
		spec.status = { phase: "Succeeded" };
		host = await start();
		issue();
		await host?.worker?.tick();
		await host?.worker?.tick();
		expect(api.removed).toBe(1);
		expect(api.current).toBeNull();
		expect(api.created).toBe(1);
		const row = await repos.runs.require(id);
		expect(row.reapedAt).toBeTruthy();
		rmSync(join(fixture.root, "workspace"), { recursive: true });
		const verify = Bun.spawnSync(
			["bash", "deploy/upcloud/dev/verify-receipt.sh", pod.origin, id, row.branch ?? "", base],
			{ env: pod.env },
		);
		expect(verify.exitCode).toBe(0);
	} finally {
		await host?.stop();
		await proxy.stop(true);
		await service.stop();
		await pod.stop();
		fixture.cleanup();
	}
}
