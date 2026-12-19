import { expect, test } from "bun:test";
import { join } from "node:path";
import { createRepos } from "../../../src/db/repos/index.ts";
import { withDb } from "../../../src/db/testing.ts";
import { RunEventBroker } from "../../../src/runs/events.ts";
import { PodCreateRefused } from "../../../src/runtime/remote/client.ts";
import { RemoteWorker } from "../../../src/runtime/remote/controller.ts";
import { descriptor } from "../../../src/runtime/remote/identity.ts";
import { relayConfig } from "../../../src/runtime/remote/profile.ts";
import { isolatedApi, operations } from "../../../src/runtime/remote/relay/api.ts";
import { callbackProxy, receiveCallback } from "../../../src/runtime/remote/relay/callback.ts";
import { channel, exchange, listen } from "../../../src/runtime/remote/relay/channel.ts";
import { RelayGate } from "../../../src/runtime/remote/relay/evidence.ts";
import { ExternalApi, values } from "../../synthetic-worker/test/external.ts";
import { hostFixture } from "./host-fixture.ts";

async function setup(
	f: ReturnType<typeof hostFixture>,
	api: ExternalApi,
	repos: ReturnType<typeof createRepos>,
	link = f.link,
) {
	const config = relayConfig({ ...f.profile, link }, f.profilePath);
	const gate = new RelayGate(config);
	const a = channel("api", link, config.apiKey, join(f.root, "api"));
	const c = channel("callback", link, config.callbackKey, join(f.root, "cb"));
	const local = isolatedApi(a, gate);
	const worker = new RemoteWorker(config, repos, new RunEventBroker(), local, undefined, gate);
	const handle = operations(link, api);
	const faults = { dropLogs: false };
	const apiService = await listen(a, async (input) => {
		if (faults.dropLogs && (input as { op: string }).op === "logs")
			throw new Error("Channel disconnected");
		return handle(input);
	});
	const receiver = await listen(c, (input) => receiveCallback(worker, input));
	const proxy = callbackProxy(worker.id, c);
	const request = (token: string, route: string, body?: unknown) =>
		proxy(
			new Request(`https://fixture.invalid/runs/${worker.id}/${route}`, {
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
				...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
			}),
		);
	return {
		worker,
		request,
		c,
		gate,
		faults,
		async [Symbol.asyncDispose]() {
			await receiver.stop();
			await apiService.stop();
		},
	};
}

test("authorizes each callback in Warren and rejects malformed, replayed and terminal results", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const api = new ExternalApi();
	await using service = await setup(f, api, repos);
	const { worker, request, c } = service;
	f.issue(f.good());
	const row = await worker.dispatch(worker.id);
	expect(row.state).toBe("running");
	const token = values(api.current?.spec?.containers[0]).WARREN_API_TOKEN ?? "";
	expect((await request(token, "inbox")).status).toBe(200);
	for (const route of [
		"inbox?extra=yes",
		"finalize-intent?agent_exit=256",
		"git-credential",
		"admin",
	])
		expect((await request(token, route)).status).toBe(403);
	expect((await request(`wrs1.${worker.id}.${"0".repeat(64)}`, "inbox")).status).toBe(403);
	await expect(exchange(c, { route: "finalize-intent", token, exit: 256 })).rejects.toThrow();
	await expect(exchange(c, { route: "remove", token, uid: "original" })).rejects.toThrow();
	const before = await request(token, "finalize-intent?agent_exit=0");
	expect(before.status).toBe(200);
	const { intent } = await before.json();
	expect(intent.attemptId).toBe(descriptor(row).attempt);
	expect((await request(token, "finalize-intent?agent_exit=1")).status).toBe(403);
	const result = {
		version: 1,
		attemptId: intent.attemptId,
		result: {
			pushed: true,
			prBranch: row.branch,
			emptyPush: false,
			dirty: false,
			commitsAhead: 1,
			commitsAheadBase: "main",
			artifacts: {},
			events: [],
			stages: [
				{ stage: "branch_push", status: "ok" },
				{ stage: "commits_ahead", status: "ok" },
			],
		},
	};
	expect((await request(token, "finalize-result", { ...result, attemptId: "wrong" })).status).toBe(
		403,
	);
	service.faults.dropLogs = true;
	expect((await request(token, "finalize-result", result)).status).toBe(403);
	expect((await repos.runs.require(worker.id)).state).toBe("running");
	service.faults.dropLogs = false;
	await Bun.sleep(2);
	f.issue(f.good());
	expect((await request(token, "finalize-result", result)).status).toBe(200);
	expect((await request(token, "finalize-result", result)).status).toBe(403);
	await worker.tick();
	await worker.tick();
	const finished = await repos.runs.require(worker.id);
	expect(finished.state).toBe("succeeded");
	expect(finished.reapedAt).toBeTruthy();
	expect((await worker.status()).dispatch.reason).toContain("already used");
	await expect(worker.dispatch(worker.id)).rejects.toThrow("consumed");
	expect(api.created).toBe(1);
	expect(api.removed).toBe(1);
});

test("requalifies transport after uncertain submission and reconciles only the original identity", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const api = new ExternalApi();
	api.lostResponse = true;
	const id = f.link.contract.runId;
	const first = async () => {
		await using old = await setup(f, api, repos);
		f.issue(f.good());
		const row = await old.worker.dispatch(id);
		expect(row.state).toBe("queued");
		expect((await old.worker.status()).dispatch.reason).toContain("reconciliation");
		expect((await old.worker.status()).paths.find((p) => p.id === "api")?.state).toBe("failed");
		return descriptor(row);
	};
	const original = await first();
	const rotated = {
		...f.link,
		peer: "100.64.0.3",
		session: crypto.randomUUID(),
		backend: crypto.randomUUID(),
	};
	{
		const wrong = { ...rotated, apiIp: "10.0.1.7" };
		await using changed = await setup(f, api, repos, wrong);
		f.issue(f.good(), wrong);
		await changed.worker.tick();
		expect((await repos.runs.require(id)).state).toBe("queued");
	}
	await using fresh = await setup(f, api, repos, rotated);
	await fresh.worker.tick();
	expect((await repos.runs.require(id)).state).toBe("queued");
	f.issue(f.good(), rotated);
	await fresh.worker.tick();
	const live = await repos.runs.require(id);
	expect(live.state).toBe("running");
	expect(descriptor(live)).toEqual({ ...original, uid: "original" });
	api.outage = true;
	await fresh.worker.cancel(id);
	expect(api.removed).toBe(0);
	expect((await repos.runs.require(id)).reapedAt).toBeNull();
	api.outage = false;
	await fresh.worker.tick();
	expect(api.removed).toBe(0);
	await Bun.sleep(2);
	f.issue(f.good(), rotated);
	await fresh.worker.tick();
	await fresh.worker.tick();
	expect(api.created).toBe(1);
	expect(api.removed).toBe(1);
	expect((await repos.runs.require(id)).reapedAt).toBeTruthy();
});

test("withdrawn proof after insertion consumes the grant without creating a worker", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const api = new ExternalApi();
	const insert = repos.runs.create.bind(repos.runs);
	repos.runs.create = async (input) => {
		const row = await insert(input);
		f.issue({});
		return row;
	};
	await using service = await setup(f, api, repos);
	f.issue(f.good());
	const { worker } = service;
	expect((await worker.status()).dispatch.allowed).toBe(true);
	expect((await worker.dispatch(worker.id)).state).toBe("queued");
	f.issue(f.good());
	await expect(worker.dispatch(worker.id)).rejects.toThrow("consumed");
	await worker.tick();
	expect(api.created).toBe(0);
	expect((await repos.runs.pendingWorker())?.id).toBe(worker.id);
});

test("withdrawal during channel authentication stops create at the final write", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const api = new ExternalApi();
	await using service = await setup(f, api, repos);
	const { worker, gate } = service;
	f.issue(f.good());
	const deadline = gate.deadline.bind(gate);
	let checks = 0;
	gate.deadline = () => {
		const until = deadline();
		if (++checks === 2) queueMicrotask(() => f.issue({ ...f.good(), preflight: undefined }));
		return until;
	};
	const row = await worker.dispatch(worker.id);
	expect(row.state).toBe("queued");
	expect(api.created).toBe(0);
	const health = await worker.status();
	expect(health.dispatch.allowed).toBe(false);
	expect(health.paths.find((row) => row.id === "api")?.state).toBe("healthy");
	expect(health.paths.find((row) => row.id === "relay")?.state).toBe("healthy");
	expect(health.paths.find((row) => row.id === "preflight")?.state).toBe("unverified");
});

test("a channel failure while sampling blocks final transition and cleanup until fresh proof", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const api = new ExternalApi();
	await using service = await setup(f, api, repos);
	const { worker, faults } = service;
	f.issue(f.good());
	await worker.dispatch(worker.id);
	if (!api.current) throw new Error("missing fixture");
	api.current.status = { phase: "Failed" };
	faults.dropLogs = true;
	await worker.tick();
	expect((await repos.runs.require(worker.id)).state).toBe("running");
	expect(api.removed).toBe(0);
	faults.dropLogs = false;
	await worker.tick();
	expect(api.removed).toBe(0);
	await Bun.sleep(2);
	f.issue(f.good());
	await worker.tick();
	expect(api.removed).toBe(1);
	expect((await repos.runs.require(worker.id)).state).toBe("failed");
});

test("cancellation preserves an observed exit across an interrupted sample, retry and restart", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const api = new ExternalApi();
	const id = f.link.contract.runId;
	{
		await using service = await setup(f, api, repos);
		f.issue(f.good());
		await service.worker.dispatch(id);
		if (!api.current) throw new Error("missing fixture");
		api.current.status = { phase: "Failed" };
		service.faults.dropLogs = true;
		await expect(service.worker.cancel(id)).rejects.toThrow("Pod exit observed");
		expect(descriptor(await repos.runs.require(id)).observedExit).toBe("Failed");
		await expect(service.worker.cancel(id)).rejects.toThrow("Pod exit observed");
	}
	await Bun.sleep(2);
	await using restarted = await setup(f, api, repos);
	await expect(restarted.worker.cancel(id)).rejects.toThrow("Pod exit observed");
	expect(api.removed).toBe(0);
	f.issue(f.good());
	expect(await restarted.worker.cancel(id)).toMatchObject({
		state: "failed",
		alreadyTerminal: true,
	});
	expect(await repos.runs.require(id)).toMatchObject({ failureReason: "finalize_unposted" });
	expect(api.removed).toBe(1);
});

test("finalization rechecks recovery proof after pod reads and before releasing a durable intent", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const api = new ExternalApi();
	await using service = await setup(f, api, repos);
	const { worker, request } = service;
	f.issue(f.good());
	await worker.dispatch(worker.id);
	const token = values(api.current?.spec?.containers[0]).WARREN_API_TOKEN ?? "";
	const intent = () => request(token, "finalize-intent?agent_exit=0");
	const read = api.read.bind(api);
	api.read = async () => {
		const pod = await read();
		f.issue({});
		return pod;
	};
	expect((await intent()).status).toBe(403);
	expect(descriptor(await repos.runs.require(worker.id)).exit).toBeUndefined();
	api.read = read;
	f.issue(f.good());
	const change = repos.runs.remoteChange.bind(repos.runs);
	repos.runs.remoteChange = async (row, patch) => {
		const next = await change(row, patch);
		f.issue({});
		return next;
	};
	expect((await intent()).status).toBe(403);
	expect(descriptor(await repos.runs.require(worker.id)).exit).toBe(0);
	repos.runs.remoteChange = change;
	await expect(worker.cancel(worker.id)).rejects.toThrow("push intent recorded");
	f.issue(f.good());
	expect(await (await intent()).json()).toMatchObject({ intent: { push: true } });
});

test("inbox approval requires proof through the completed pod inspection", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const api = new ExternalApi();
	await using service = await setup(f, api, repos);
	const { worker, request } = service;
	f.issue(f.good());
	await worker.dispatch(worker.id);
	const token = values(api.current?.spec?.containers[0]).WARREN_API_TOKEN ?? "";
	const read = api.read.bind(api);
	api.read = async () => {
		const pod = await read();
		f.issue({});
		return pod;
	};
	expect((await request(token, "inbox")).status).toBe(403);
	api.read = read;
	// The synthetic worker exits on a refused inbox. Requalification is for
	// reconciliation only. It does not restart the worker or retry admission.
	if (!api.current) throw Error("missing pod");
	api.current.status = { phase: "Failed" };
	f.issue(f.good());
	await worker.tick();
	await worker.tick();
	expect(await repos.runs.require(worker.id)).toMatchObject({
		state: "failed",
		failureReason: "finalize_unposted",
	});
	expect(api.created).toBe(1);
	expect(api.removed).toBe(1);
});

for (const refusal of [true, false]) {
	test(`pending ownership survives withdrawal during named absence verification, refusal=${refusal}`, async () => {
		using f = hostFixture();
		await using db = await withDb();
		const repos = createRepos(db.db);
		const api = new ExternalApi();
		await using service = await setup(f, api, repos);
		const { worker } = service;
		f.issue(f.good());
		if (refusal)
			api.create = async () => {
				throw new PodCreateRefused("Forbidden");
			};
		const read = api.read.bind(api);
		api.read = async () => {
			const pod = await read();
			if (!pod) f.issue({});
			return pod;
		};
		await worker.dispatch(worker.id);
		if (!refusal) await worker.cancel(worker.id);
		await worker.tick();
		expect(await repos.runs.pendingWorker()).toMatchObject({
			id: worker.id,
			reapedAt: null,
			state: refusal ? "failed" : "cancelled",
		});
		api.read = read;
		f.issue(f.good());
		await worker.tick();
		expect((await repos.runs.require(worker.id)).reapedAt).toBeTruthy();
		expect(await repos.runs.pendingWorker()).toBeUndefined();
	});
}

for (const source of ["create", "poll", "inbox"]) {
	test(`queued worker keeps the UID without starting if proof lapses during ${source}`, async () => {
		using f = hostFixture();
		await using db = await withDb();
		const repos = createRepos(db.db);
		const api = new ExternalApi();
		const create = api.create.bind(api);
		api.create = async (pod) => {
			const response = await create(pod);
			if (source === "create") f.issue({});
			else response.status = { phase: "Pending" };
			return response;
		};
		await using service = await setup(f, api, repos);
		const { worker, request } = service;
		f.issue(f.good());
		const row = await worker.dispatch(worker.id);
		expect(row.state).toBe("queued");
		if (!api.current) throw Error("missing pod");
		api.current.status = { phase: "Running" };
		const read = api.read.bind(api);
		api.read = async () => {
			const response = await read();
			f.issue({});
			return response;
		};
		if (source === "poll") await worker.tick();
		if (source === "inbox") {
			const token = values(api.current.spec?.containers[0]).WARREN_API_TOKEN ?? "";
			expect((await request(token, "inbox")).status).toBe(403);
		}
		const pending = await repos.runs.require(worker.id);
		expect(pending).toMatchObject({ state: "queued", startedAt: null, reapedAt: null });
		expect(descriptor(pending).uid).toBe("original");
		expect(
			(await repos.events.listByRun(worker.id)).some(
				(e) =>
					e.kind === "worker.phase" && (e.payloadJson as { phase: string }).phase === "Running",
			),
		).toBe(false);
		api.read = read;
		if (source === "inbox") api.current.status = { phase: "Failed" };
		f.issue(f.good());
		await worker.tick();
		expect((await repos.runs.require(worker.id)).state).toBe(
			source === "inbox" ? "failed" : "running",
		);
		expect(api.created).toBe(1);
	});
}
