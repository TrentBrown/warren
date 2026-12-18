import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isTerminalRunState } from "../../src/core/wire.ts";
import { openDatabase } from "../../src/db/client.ts";
import { createRepos, type Repos } from "../../src/db/repos/index.ts";
import { reapRun } from "../../src/runs/index.ts";
import { createHmacRunTokenMinter } from "../../src/runs/spawn/run-token.ts";
import { FakeProvider } from "../../src/runtime/fake/fake-provider.ts";
import { FinalizeCoordinator } from "../../src/runtime/k8s/finalize-coordinator.ts";
import { parseFinalizeResultEnvelope } from "../../src/runtime/k8s/finalize-wire.ts";
import { bearerAuth, runScopedAuth } from "../../src/server/auth.ts";
import { createBridgeRegistry } from "../../src/server/bridges.ts";
import { buildApiRoutes } from "../../src/server/handlers/route-table.ts";
import { depsFor, silentLogger, tcpUrl } from "../../src/server/handlers/runs.test-helpers.ts";
import { IdempotencyStore } from "../../src/server/idempotency.ts";
import { startServer } from "../../src/server/server.ts";
import type { Route, ServerDeps } from "../../src/server/types.ts";
import { createGitFixture } from "../../src/workspace/git/test-fixture.ts";
import { LocalPod } from "./test/pod.ts";

async function until(check: () => Promise<boolean>, pod: LocalPod) {
	const limit = Date.now() + 8000;
	while (!(await check())) {
		if (Date.now() > limit) {
			throw new Error(`lifecycle stalled: ${JSON.stringify(pod.logs)} `);
		}
		await Bun.sleep(10);
	}
}

class Callbacks {
	requests = 0;
	readonly calls: string[] = [];
	readonly outcomes: string[] = [];
	readonly coordinator = new FinalizeCoordinator();
	routes(deps: ServerDeps): Route[] {
		return buildApiRoutes(deps).map((route) => ({
			...route,
			handler: async (ctx) => {
				if (ctx.actor?.kind !== "run") return route.handler(ctx);
				const id = ctx.actor.runId;
				const path = ctx.url.pathname;
				this.calls.push(path);
				if (!id || id !== ctx.params.id) throw new Error("callback run mismatch");
				if (!path.endsWith("/finalize-result")) return route.handler(ctx);
				const envelope = parseFinalizeResultEnvelope(await ctx.request.clone().json());
				if (this.coordinator.peekIntent(id)?.attemptId !== envelope.attemptId)
					throw new Error("attempt mismatch");
				this.outcomes.push(this.coordinator.submit(id, "wrong-attempt", envelope.result));
				const response = await route.handler(ctx);
				const body = (await response.clone().json()) as { outcome: string };
				this.outcomes.push(body.outcome);
				return response;
			},
		}));
	}
}

async function refused(pod: LocalPod, env: Record<string, string>, pattern: RegExp) {
	const proc = pod.start(env);
	const output = new Response(proc.stdout).text();
	expect(await proc.exited).toBe(1);
	expect(await output).toBe("");
	expect(await pod.errors.at(-1)).toMatch(pattern);
}

async function verifyRefusals(pod: LocalPod) {
	const env = await pod.initialize();
	const cwd = env.WARREN_WORKSPACE_PATH;
	await refused(
		pod,
		{ ...env, WARREN_RUN_ID: "run_operator", WARREN_API_TOKEN: pod.secret },
		/run-scoped/,
	);
	await refused(pod, { ...env, WARREN_API_TOKEN: "" }, /invalid synthetic/);
	await refused(pod, { ...env, WARREN_API_URL: "https://example.invalid" }, /local Warren/);
	await pod.git(cwd, "remote", "set-url", "--push", "origin", "https://example.invalid/forbidden");
	await refused(pod, env, /local fixture origin/);
	await pod.git(cwd, "remote", "set-url", "--push", "origin", pod.origin);
	await Bun.write(join(cwd, "synthetic-mode"), "invalid");
	await refused(pod, env, /unknown synthetic mode/);
	await Bun.write(join(cwd, "synthetic-mode"), "success");
	await Bun.write(join(pod.origin, "synthetic-worker/enabled"), "no");
	await refused(pod, env, /unmarked fixture/);
}

function request(url: string, token: string, body?: object) {
	return fetch(url, {
		method: body ? "POST" : "GET",
		headers: {
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
			"Idempotency-Key": "one-request",
		},
		body: body ? JSON.stringify(body) : undefined,
		signal: AbortSignal.timeout(10000),
	});
}

async function verifyHistory(
	repos: Repos,
	id: string,
	mode: string,
	codes: number[],
	signal: string,
) {
	const events = await repos.events.listByRun(id);
	const progress = events.filter((e) => e.kind === "text");
	expect(progress[0]?.payloadJson).toEqual({ text: `synthetic started ${id}` });
	expect(progress.length).toBe(mode === "success" ? 2 : 1);
	const terminal = events.filter(
		(e) => e.kind === "state_change" && JSON.stringify(e.payloadJson).includes("agent_end"),
	);
	expect(terminal).toHaveLength(1);
	expect(terminal[0]?.origin).toBe("warren");
	expect(terminal[0]?.payloadJson).toMatchObject({ type: "agent_end", synthesized: true });
	expect(events.some((e) => e.kind === "reap_failed")).toBe(false);
	expect(terminal[0]?.sandboxEventSeq).toBeGreaterThan(progress[0]?.sandboxEventSeq ?? Infinity);
	if (mode === "wait") {
		expect(events.some((e) => e.kind === "cancel.requested")).toBe(true);
		expect(events.find((e) => e.kind === "cancel_requested")?.payloadJson).toMatchObject({
			signal,
		});
		expect(codes).not.toContain(124);
		expect(codes).not.toContain(0);
	}
}

async function verifyDelivery(pod: LocalPod, id: string, branch: string | null, mode: string) {
	const ref = `refs/heads/${branch}`;
	const commits = await pod.git(pod.origin, "rev-list", "--count", `main..${ref}`);
	if (mode === "success") {
		expect(commits.trim()).toBe("1");
		expect(await pod.git(pod.origin, "show", `${ref}:synthetic-receipt.txt`)).toBe(
			`completed ${id}\n`,
		);
	} else {
		expect(commits.trim()).toBe("0");
		expect(await pod.git(pod.origin, "ls-tree", ref, "synthetic-receipt.txt")).toBe("");
	}
}

async function dispatchOnce(repos: Repos, pod: LocalPod, projectPath: string) {
	const project = await repos.projects.create({
		gitUrl: pod.origin,
		localPath: projectPath,
		defaultBranch: "main",
	});
	const name = "fixture-worker";
	await repos.agents.upsert({
		name,
		renderedJson: {
			name,
			version: 1,
			sections: { system: "test" },
			resolvedFrom: [],
			frontmatter: {},
		},
	});
	const dispatch = async () => {
		const res = await request(`${pod.url}/runs`, pod.secret, {
			project: project.id,
			agent: name,
			prompt: "fixture",
		});
		if (res.status !== 201) throw new Error(await res.text());
		return ((await res.json()) as { run: { id: string } }).run.id;
	};
	const [id, replay] = await Promise.all([dispatch(), dispatch()]);
	expect(replay).toBe(id);
	expect(pod.dispatches).toBe(1);
	expect(await repos.runs.listAll()).toHaveLength(1);
	return id;
}

async function cancelWaitingRun(
	pod: LocalPod,
	repos: Repos,
	callbacks: Callbacks,
	id: string,
	url: string,
	token: string,
) {
	await until(() => repos.events.hasKind(id, "text"), pod);
	expect((await request(`${url}/inbox`, "invalid")).status).toBe(401);
	expect((await request(`${pod.url}/runs/run_other/inbox`, token)).status).toBe(403);
	await until(async () => pod.workers.some((w) => w.exitCode === 1), pod);
	expect(pod.logs.filter((log) => log.length === 0)).toHaveLength(1);
	expect(await Promise.race(pod.errors)).toContain("EEXIST");
	const before = callbacks.requests;
	await refused(pod, await pod.initialize(), /EEXIST/);
	expect(callbacks.requests).toBe(before);
	expect(callbacks.calls).toEqual([`/runs/${id}/inbox`]);
	expect(pod.cancelSignals).toBe(0);
	expect((await request(`${url}/cancel`, pod.secret, { reason: "fixture cancel" })).status).toBe(
		200,
	);
	expect(pod.cancelSignals).toBe(1);
	await until(async () => pod.workers.every((worker) => worker.exitCode !== null), pod);
}

async function checkExit(pod: LocalPod, mode: string) {
	const codes = await Promise.all(pod.workers.map((p) => p.exited));
	if (mode !== "wait" && codes[0] !== (mode === "success" ? 0 : 42))
		throw new Error(JSON.stringify([codes, pod.logs, await Promise.all(pod.errors)]));
	return codes;
}

describe("synthetic worker", () => {
	for (const [mode, signal] of [
		["success", "SIGTERM"],
		["failure", "SIGTERM"],
		["wait", "SIGTERM"],
		["wait", "SIGINT"],
	] as const) {
		const scenario = mode === "wait" ? `${mode} with ${signal}` : mode;
		test(`exercises the pod lifecycle for ${scenario}`, async () => {
			const fixture = await createGitFixture();
			const db = await openDatabase({ path: ":memory:" });
			const repos = createRepos(db);
			const pod = new LocalPod(fixture.root, crypto.randomUUID(), signal);
			const callbacks = new Callbacks();
			const runtimeProvider = pod.provider(callbacks.coordinator, mode === "wait");
			const base = await depsFor(repos, new FakeProvider());
			const bridges = createBridgeRegistry({
				repos,
				broker: base.broker,
				runtimeProvider,
				reap: reapRun,
			});
			const deps = {
				...base,
				runtimeProvider,
				bridges,
				finalizeCoordinator: callbacks.coordinator,
				idempotencyStore: new IdempotencyStore(),
			};
			const server = startServer(deps, {
				transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
				logger: silentLogger,
				previewProxy: async () => {
					callbacks.requests++;
					return null;
				},
				auth: runScopedAuth(bearerAuth(pod.secret), pod.secret),
				runActivityCheck: async (id) => {
					const run = await repos.runs.get(id);
					return run !== null && !isTerminalRunState(run.state);
				},
				routes: callbacks.routes(deps),
			});
			try {
				pod.url = tcpUrl(server);
				await pod.prepare(fixture.path, mode);
				const id = await dispatchOnce(repos, pod, fixture.path);
				const url = `${pod.url}/runs/${id}`;
				const token = createHmacRunTokenMinter(pod.secret).mint(id);
				if (mode === "wait") {
					await cancelWaitingRun(pod, repos, callbacks, id, url, token);
				}
				const codes = await checkExit(pod, mode);
				await until(async () => isTerminalRunState((await repos.runs.require(id)).state), pod);
				const row = await repos.runs.require(id);
				expect(row.state).toBe(mode === "success" ? "succeeded" : "failed");
				await verifyHistory(repos, id, mode, codes, signal);
				expect(callbacks.calls[0]).toBe(`/runs/${id}/inbox`);
				expect(callbacks.calls).toContain(`/runs/${id}/finalize-intent`);
				expect(callbacks.calls.at(-1)).toBe(`/runs/${id}/finalize-result`);
				expect(callbacks.outcomes).toEqual(["stale", "accepted"]);
				expect(callbacks.coordinator.pendingCount).toBe(0);
				expect((await request(`${url}/inbox`, token)).status).toBe(401);
				const count = callbacks.requests;
				await refused(pod, await pod.initialize(), /EEXIST/);
				expect(row.branch).toBeTruthy();
				await verifyDelivery(pod, id, row.branch, mode);
				expect(callbacks.requests).toBe(count);
				if (mode === "success") {
					const env = await pod.initialize();
					await refused(
						pod,
						{
							...env,
							WARREN_RUN_ID: "run_invalid",
							WARREN_API_TOKEN: createHmacRunTokenMinter("wrong-key").mint("run_invalid"),
						},
						/inbox callback rejected/,
					);
					expect(callbacks.requests).toBe(count + 1);
					await verifyRefusals(pod);
					expect(callbacks.requests).toBe(count + 1);
				}
			} finally {
				await pod.stop();
				await bridges.stopAll();
				await server.stop();
				await db.close();
				fixture.cleanup();
			}
		}, 30000);
	}
});
