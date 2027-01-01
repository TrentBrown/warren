import { expect, test } from "bun:test";
import { createRepos } from "../../src/db/repos/index.ts";
import { withDb } from "../../src/db/testing.ts";
import { RunEventBroker } from "../../src/runs/events.ts";
import { LifecycleStreamBroker } from "../../src/runs/lifecycle-stream.ts";
import { FakeProvider } from "../../src/runtime/fake/fake-provider.ts";
import { RemoteWorker } from "../../src/runtime/remote/controller.ts";
import { workerStatus } from "../../src/runtime/remote/history.ts";
import { bootBridges } from "../../src/server/bridges.ts";
import { bootRemote, startRemote } from "../../src/server/main/remote-worker.ts";
import { ExternalApi, testConfig, values } from "./test/external.ts";

async function setup() {
	const handle = await withDb();
	const repos = createRepos(handle.db),
		broker = new RunEventBroker(),
		api = new ExternalApi(),
		config = testConfig();
	const stream = new LifecycleStreamBroker();
	const owner = () => new RemoteWorker(config, repos, broker, api, stream);
	const start = async () => {
		const worker = owner();
		const row = await worker.dispatch(worker.id);
		const token = values(api.current?.spec?.containers[0]).WARREN_API_TOKEN ?? "";
		return { row, token, worker };
	};
	return {
		repos,
		broker,
		stream,
		api,
		config,
		owner,
		start,
		async [Symbol.asyncDispose]() {
			await handle.close();
		},
	};
}
test("keeps uncertain create durable across restart, outage and relock", async () => {
	await using f = await setup();
	f.api.lostResponse = true;
	const { row } = await f.start();
	f.api.outage = true;
	const next = f.owner();
	await next.tick();
	expect((await next.dispatch(row.id)).id).toBe(row.id);
	expect(f.api.created).toBe(1);
	const provider = new FakeProvider();
	const { registry, resumed } = await bootBridges({
		repos: f.repos,
		broker: f.broker,
		runtimeProvider: provider,
	});
	expect(resumed).toHaveLength(0);
	expect(provider.calls).toHaveLength(0);
	await registry.stopAll();
	f.config.admit = undefined;
	await expect(f.owner().dispatch(row.id)).rejects.toThrow("locked");
	f.api.outage = false;
	await f.owner().tick();
	expect((await f.repos.runs.require(row.id)).state).toBe("running");
	f.api.current = null;
	await f.owner().tick();
	expect((await f.repos.runs.require(row.id)).reapedAt).toBeNull();
	f.config.admit = true;
	f.config.contract.runId = "run_000000000000";
	await expect(f.owner().dispatch(f.config.contract.runId)).rejects.toThrow("previous");
	expect(f.api.created).toBe(1);
});

test("refuses identity drift and retries cleanup only against the bound UID", async () => {
	await using f = await setup();
	const { row, worker } = await f.start();
	await worker.tick();
	const pod = f.api.current;
	if (!pod?.metadata) throw new Error("missing pod");
	pod.metadata.uid = "replacement";
	await worker.cancel(row.id);
	expect(f.api.removed).toBe(0);
	expect((await f.repos.runs.require(row.id)).reapedAt).toBeNull();
	pod.metadata.uid = "original";
	f.config.apiIp = "10.1.1.1";
	await f.owner().tick();
	expect(f.api.removed).toBe(0);
	f.config.apiIp = "10.0.0.7";
	await f.owner().tick();
	await f.owner().tick();
	expect(f.api.removed).toBe(1);
	expect((await f.repos.runs.require(row.id)).reapedAt).toBeTruthy();
});

test("fails a confirmed init failure without posting or fabricating measurements", async () => {
	await using f = await setup();
	const { row, worker } = await f.start();
	if (!f.api.current) throw new Error();
	f.api.current.status = { phase: "Failed" };
	f.api.metrics = async () => {
		throw new Error("not installed");
	};
	f.api.output.push('{"kind":"text","origin":"warren","payload":{"text":"private"}}');
	await worker.tick();
	expect(await f.repos.runs.require(row.id)).toMatchObject({
		state: "failed",
		failureReason: "finalize_unposted",
	});
	const events = await f.repos.events.listByRun(row.id);
	expect(events.find((e) => e.kind === "worker.resources")?.payloadJson).toMatchObject({
		usage: null,
	});
	expect(JSON.stringify(events)).not.toContain("private");
	expect(f.api.removed).toBe(1);
});

const result = {
	pushed: true,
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
};
async function intent(worker: RemoteWorker, token: string) {
	const response = await worker.callback(token, "finalize-intent", 0);
	if (!("intent" in response)) throw new Error();
	return response.intent;
}
test("recovers one intent and rejects stale, conflicting and duplicate results", async () => {
	await using f = await setup();
	const { worker, token, row } = await f.start();
	const before = await intent(worker, token);
	const restarted = f.owner();
	expect(await intent(restarted, token)).toEqual(before);
	await expect(restarted.callback(token, "finalize-intent", 42)).rejects.toThrow("changed");
	const envelope = {
		version: 1,
		attemptId: before.attemptId,
		result: { ...result, prBranch: row.branch },
	};
	const post = (attemptId: string) =>
		restarted.callback(token, "finalize-result", undefined, { ...envelope, attemptId });
	await expect(post("stale")).rejects.toThrow("Stale");
	const both = await Promise.allSettled([post(before.attemptId), post(before.attemptId)]);
	expect(both.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
	expect((await f.repos.runs.require(row.id)).state).toBe("succeeded");
	expect((await worker.cancel(row.id)).alreadyTerminal).toBe(true);
	expect(
		(await f.repos.events.listByRun(row.id)).filter((e) => e.kind === "worker.result"),
	).toHaveLength(1);
});

test("refuses to cancel after granting a fixture push", async () => {
	await using f = await setup();
	const { worker, token, row } = await f.start();
	const { attemptId } = await intent(worker, token);
	await expect(worker.cancel(row.id)).rejects.toThrow("push intent recorded");
	expect(attemptId).toBeTruthy();
});
test("cancels before intent and rejects a late result", async () => {
	await using f = await setup();
	const { worker, token, row } = await f.start();
	const attemptId = "late";
	const old = await f.repos.runs.require(row.id);
	f.api.outage = true;
	await worker.cancel(row.id);
	expect(await f.repos.runs.remoteChange(old, { state: "succeeded" })).toBeUndefined();
	await expect(
		worker.callback(token, "finalize-result", undefined, { version: 1, attemptId, result }),
	).rejects.toThrow("Invalid");
	expect((await f.repos.runs.require(row.id)).state).toBe("cancelled");
	f.api.outage = false;
	await f.owner().tick();
	expect(f.api.removed).toBe(1);
});

test("cancel observes an already failed init before settling or deleting", async () => {
	await using f = await setup();
	const { row, worker } = await f.start();
	if (!f.api.current) throw new Error();
	f.api.current.status = { phase: "Failed" };
	expect(await worker.cancel(row.id)).toMatchObject({ state: "failed", alreadyTerminal: true });
	expect(await f.repos.runs.require(row.id)).toMatchObject({
		state: "failed",
		failureReason: "finalize_unposted",
	});
	expect(f.api.removed).toBe(1);
});

test("requires an observed running pod before granting a push", async () => {
	await using f = await setup();
	const { worker, token, row } = await f.start();
	if (!f.api.current) throw new Error();
	for (const phase of ["Unknown", undefined, "Pending"]) {
		f.api.current.status = { phase };
		await expect(intent(worker, token)).rejects.toThrow("unavailable");
	}
	expect((await f.repos.runs.require(row.id)).agentEndedAt).toBeNull();
});

for (const other of [false, true])
	test(`a missing worker profile invalidates stale measurements on restart (Codex ${other})`, async () => {
		await using f = await setup();
		const { worker, row } = await f.start();
		await worker.tick();
		const warnings: string[] = [];
		if (other) {
			const assignment = {
				runId: "run_0123456789ab",
				base: "a".repeat(40),
				job: `agent-${"2".repeat(32)}`,
				digest: "c".repeat(64),
				socket: "/unused",
			};
			const active = await bootRemote(
				{ assignment, worker: undefined },
				f.repos,
				f.broker,
				{ warn: (_, message) => warnings.push(message) },
				f.stream,
			);
			await active?.stop();
		} else
			await startRemote(
				undefined,
				f.repos,
				f.broker,
				{ warn: (_, message) => warnings.push(message) },
				f.stream,
			);
		expect(warnings).toHaveLength(1);
		expect(await workerStatus(row.id, f.repos)).toMatchObject({
			workerPhase: "restore matching worker profile",
			workerUsage: null,
		});
		expect(f.api.removed).toBe(0);
	});

for (const commitsAheadBase of [undefined, "other"]) {
	test(`does not accept a clean push as success against ${commitsAheadBase}`, async () => {
		await using f = await setup();
		const { worker, token, row } = await f.start();
		const { attemptId } = await intent(worker, token);
		await worker.callback(token, "finalize-result", undefined, {
			version: 1,
			attemptId,
			result: { ...result, commitsAheadBase, prBranch: row.branch },
		});
		expect(await f.repos.runs.require(row.id)).toMatchObject({
			state: "failed",
			failureReason: "finalize_failed",
		});
	});
}

for (const [reason, patch] of Object.entries({
	failure: { events: [{ kind: "reap_failed", payload: { step: "branch_push" } }] },
	error: { stages: [{ stage: "branch_push", status: "ok", error: "failed" }, result.stages[1]] },
	duplicate: { stages: [...result.stages, { stage: "branch_push", status: "skipped" }] },
	dirty: { dirtyPaths: ["unexpected"] },
})) {
	test(`rejects contradictory success evidence: ${reason}`, async () => {
		await using f = await setup();
		const { worker, token, row } = await f.start();
		const { attemptId } = await intent(worker, token);
		await worker.callback(token, "finalize-result", undefined, {
			version: 1,
			attemptId,
			result: { ...result, ...patch, prBranch: row.branch },
		});
		expect(await f.repos.runs.require(row.id)).toMatchObject({
			state: "failed",
			failureReason: "finalize_failed",
		});
	});
}

test("publishes durable transitions to the shared console stream", async () => {
	await using f = await setup();
	const events = f.stream.subscribe();
	try {
		const { worker, token, row } = await f.start();
		const { attemptId } = await intent(worker, token);
		await worker.callback(token, "finalize-result", undefined, {
			version: 1,
			attemptId,
			result: { ...result, prBranch: row.branch },
		});
		for (const state of ["queued", "running", "succeeded"]) {
			expect((await events.next()).value).toMatchObject({
				runId: row.id,
				state,
				hook: "worker_state",
			});
		}
		await worker.tick();
		await worker.tick();
		expect((await events.next()).value).toMatchObject({
			runId: row.id,
			state: "succeeded",
			hook: "worker_removed",
		});
	} finally {
		await events.return();
	}
});

test("pending fixtures stay in the most recent window with a full page of earlier starts", async () => {
	await using f = await setup();
	const runs = f.repos.runs;
	const old = new Date("2020-01-01T00:00:00Z");
	for (let i = 0; i < 200; i++) {
		const prior = await runs.create({
			agentName: "previous",
			projectId: null,
			trigger: "manual",
			renderedAgentJson: {},
			prompt: "local",
			now: old,
		});
		await runs.markRunning(prior.id, old);
		await runs.finalize(prior.id, "succeeded", old);
	}
	const create = f.api.create.bind(f.api);
	f.api.create = async (pod) => {
		const created = await create(pod);
		created.status = { phase: "Pending" };
		return created;
	};
	const { row } = await f.start();
	expect((await runs.listAll({ limit: 200 }))[0]).toMatchObject({
		id: row.id,
		state: "queued",
		startedAt: null,
	});
}, 30000);

test("repeated cleanup refusals preserve the verified phase without flooding history", async () => {
	await using f = await setup();
	const { row, worker } = await f.start();
	if (!f.api.current) throw new Error();
	f.api.current.status = { phase: "Failed" };
	const remove = f.api.remove.bind(f.api);
	f.api.remove = async () => {
		throw new Error("denied");
	};
	await worker.tick();
	const atFailure = await f.repos.events.listByRun(row.id);
	expect(atFailure.some((e) => e.kind === "worker.cleanup")).toBe(true);
	await worker.tick();
	expect(await f.repos.events.listByRun(row.id)).toEqual(atFailure);
	expect((await workerStatus(row.id, f.repos)).workerPhase).toBe("Failed");
	f.api.remove = remove;
	await worker.tick();
	await worker.tick();
	expect((await f.repos.runs.require(row.id)).reapedAt).toBeTruthy();
});

test("an unconfirmed submission only announces a queued record", async () => {
	await using f = await setup();
	f.api.create = async () => {
		throw new Error("denied");
	};
	const events = f.stream.subscribe();
	try {
		const { row } = await f.start();
		expect((await events.next()).value).toMatchObject({
			runId: row.id,
			state: "queued",
			hook: "worker_state",
		});
		expect(row.reapedAt).toBeNull();
	} finally {
		await events.return();
	}
});
