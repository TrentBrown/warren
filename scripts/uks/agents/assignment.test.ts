import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRepos } from "../../../src/db/repos/index.ts";
import { withDb } from "../../../src/db/testing.ts";
import { LifecycleStreamBroker } from "../../../src/runs/lifecycle-stream.ts";
import { tickWatchdog } from "../../../src/runs/watchdog.ts";
import { FakeProvider } from "../../../src/runtime/fake/fake-provider.ts";
import {
	type AssignmentProfile,
	assignmentProfile,
	validateObservation,
} from "../../../src/runtime/remote/assignment-link.ts";
import { bearerAuth } from "../../../src/server/auth.ts";
import { depsFor, makeRecordingLogger } from "../../../src/server/handlers/runs.test-helpers.ts";
import { bootRemote, remoteProfiles } from "../../../src/server/main/remote-worker.ts";
import { startServer } from "../../../src/server/server.ts";
import type { ServerDeps } from "../../../src/server/types.ts";

const browser = process.env.WARREN_ASSIGNMENT_CONSOLE_TEST === "1";
const prompt = "Implement the approved disposable page change";
const token = "local-test-token";
const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
const root = "scripts/uks/agents";
async function until(done: () => Promise<boolean>) {
	for (let i = 0; i < 200; i++) {
		if (await done()) return;
		await Bun.sleep(40);
	}
	throw Error("Timed out observing assignment");
}

async function endpoint(deps: ServerDeps, p: AssignmentProfile) {
	const { logger, lines } = makeRecordingLogger();
	const url = `${p.socket}.http`;
	const profile = remoteProfiles({ WARREN_CODEX_ASSIGNMENT: JSON.stringify(p) }, true);
	const watcher = await bootRemote(
		profile,
		deps.repos,
		deps.broker,
		logger,
		new LifecycleStreamBroker(),
	);
	if (!watcher || !("assignment" in watcher.services)) throw Error();
	const assignment = watcher.services.assignment;
	const server = startServer(
		{ ...deps, assignment, uiDistDir: browser ? "src/ui/dist" : null },
		{ transport: { kind: "unix", path: url }, auth: bearerAuth(token), logger },
	);

	const api = (path: string, body?: unknown, auth = true) =>
		fetch(`http://localhost/runs${path}`, {
			unix: url,
			headers: auth ? headers : {},
			...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
		});
	return {
		api,
		url,
		assignment,
		async stop() {
			await server.stop();
			await watcher.stop();
			privateCheck(lines);
		},
	};
}
function privateCheck(data: unknown) {
	const s = JSON.stringify(data);
	expect(s).not.toContain(token);
	expect(s).not.toContain(prompt);
}

async function mcp(
	dir: string,
	url: string,
	profile: AssignmentProfile,
	action: string,
	args: object = {},
) {
	const proc = Bun.spawn(
		["python3", "-IB", `${root}/codex_mcp.py`, url, `${dir}/token`, profile.runId, profile.base],
		{ stdin: "pipe", stdout: "pipe", stderr: "pipe" },
	);
	const request = {
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: { name: `warren_codex_${action}`, arguments: args },
	};
	proc.stdin.write(`${JSON.stringify(request)}\n`);
	proc.stdin.end();
	const out = await new Response(proc.stdout).text();
	const err = await new Response(proc.stderr).text();
	privateCheck([err, out]);
	expect(err).toBe("");
	expect(await proc.exited).toBe(0);
	const reply = JSON.parse(out).result;
	return reply.isError ? null : JSON.parse(reply.content[0].text);
}

async function refusals(api: Awaited<ReturnType<typeof endpoint>>["api"], p: AssignmentProfile) {
	const base = { placement: "kubernetes", runId: p.runId, base: p.base, digest: p.digest };
	const body = { ...base, assignment: "codex" };
	for (const input of [
		base,
		{ ...body, assignment: "other" },
		{ ...body, digest: "0".repeat(64) },
		{ ...body, command: "echo" },
	]) {
		expect((await api("", input)).status).toBe(400);
	}
	expect((await api("", body, false)).ok).toBe(false);
	expect((await api(`/${p.runId}`)).status).toBe(404);
}

async function exercise(dir: string, p: AssignmentProfile, cancel: boolean) {
	await using db = await withDb();
	const repos = createRepos(db.db);
	const deps = await depsFor(repos, new FakeProvider());
	let s = await endpoint(deps, p);
	const tool = (action: string, args?: object) => mcp(dir, s.url, p, action, args);
	const path = `/${p.runId}`;
	try {
		await refusals(s.api, p);
		expect(await tool("submit", { prompt: "unapproved" })).toBeNull();
		expect(await tool("submit", { prompt, extra: true })).toBeNull();
		expect(await tool("submit", { prompt })).toMatchObject({ runId: p.runId });
		await until(async () => existsSync(`${dir}/running`));
		await s.assignment.tick();
		expect(await tool("submit", { prompt })).toMatchObject({ runId: p.runId, state: "running" });
		const list = await (await s.api("")).json();
		expect(list.runs).toMatchObject([{ id: p.runId, state: "running", runtimeBackend: "k8s" }]);
		privateCheck(list);
		const watched = await tickWatchdog({
			repos,
			runtimeProvider: deps.runtimeProvider,
			heartbeatTimeoutMs: 1,
			now: () => new Date(Date.now() + 60000),
			reap: async () => {
				throw Error("unexpected local reap");
			},
		});
		expect(watched).toEqual({ timedOut: [], reconciled: [], errors: [] });
		if (browser && !cancel)
			await (await import("./assignment-console.ts")).checkConsole(
				s.url,
				p.runId,
				token,
				"interactive",
			);
		expect((await s.api(`${path}/cancel`, {}, false)).ok).toBe(false);
		expect((await s.api(`${path}/steer`, { body: "text" })).ok).toBe(false);
		expect((await s.api("", { retryOf: p.runId })).ok).toBe(false);
		expect(await tool("result")).toBeNull();
		await s.stop();
		s = await endpoint(deps, { ...p, socket: `${dir}/missing` });
		await s.assignment.tick();
		expect((await tool("status")).phase).toContain("Unconfirmed");
		await s.stop();
		s = await endpoint(deps, p);
		await s.assignment.tick();
		expect((await tool("status")).phase).toBe("interactive");
		if (cancel) expect((await tool("cancel")).phase).toBe("Stopping");
		writeFileSync(`${dir}/continue`, "");
		await until(async () => existsSync(`${dir}/finished`));
		await until(async () => !!(await repos.runs.require(p.runId)).reapedAt);
		const state = cancel ? "cancelled" : "succeeded";
		expect(await tool("status")).toMatchObject({ state });
		if (cancel) expect(await tool("result")).toBeNull();
		else
			expect(await tool("result")).toMatchObject({
				state,
				base: p.base,
				branch: `refs/heads/warren/${p.job}`,
				commit: expect.stringMatching(/^[0-9a-f]{40}$/),
			});
		expect(await tool("submit", { prompt })).toMatchObject({ runId: p.runId, state });
		if (browser && !cancel)
			await (await import("./assignment-console.ts")).checkConsole(
				s.url,
				p.runId,
				token,
				"Removal confirmed",
			);
		const events = await repos.events.listByRun(p.runId);
		expect(events.some((e) => e.kind === "worker.phase")).toBe(true);
		privateCheck([events, await (await s.api(path)).json()]);
	} finally {
		await s.stop();
	}
}

async function lab(cancel: boolean) {
	const dir = mkdtempSync("/tmp/warren-assignment-");
	writeFileSync(`${dir}/token`, token, { mode: 0o600 });
	const controller = Bun.spawn(["python3", "-IB", `${root}/test_assignment.py`, "lab", dir], {
		stdin: "pipe",
		stderr: "pipe",
		stdout: "pipe",
	});
	try {
		await until(async () => existsSync(`${dir}/profile`));
		const raw = readFileSync(`${dir}/profile`, "utf8");
		const p = assignmentProfile(raw, true);
		if (!p) throw Error();
		await exercise(dir, p, cancel);
		controller.stdin.write("stop\n");
		controller.stdin.end();
		const err = await new Response(controller.stderr).text();
		privateCheck([err, await new Response(controller.stdout).text()]);
		expect(err).toBe("");
		expect(await controller.exited).toBe(0);
	} finally {
		if (controller.exitCode === null) controller.kill();
		await controller.exited;
		rmSync(dir, { recursive: true, force: true });
	}
}
if (process.platform === "linux") {
	test("T3 stdio to Warren, private Codex owner, cleanup and Git", () => lab(false), 30000);
	test("T3 cancels the same supervised run after a service restart", () => lab(true), 30000);
}

test("rejects ambiguous status and profile inputs", () => {
	const p = {
		runId: "run_0123456789ab",
		base: "a".repeat(40),
		job: `agent-${"3".repeat(32)}`,
		digest: "b".repeat(64),
		socket: "/tmp/not-used",
	};
	expect(assignmentProfile(undefined, true)).toBeUndefined();
	expect(() => assignmentProfile(JSON.stringify(p), false)).toThrow();
	expect(() => assignmentProfile("{}", true)).toThrow();
	const ok = {
		runId: p.runId,
		base: p.base,
		job: p.job,
		generation: "id",
		phase: "complete" as const,
		account: false,
		stop: false,
		branch: `refs/heads/warren/${p.job}`,
		commit: "c".repeat(40),
	};
	expect(validateObservation(p, ok)).toEqual(ok);
	for (const change of [
		{ other: 1 },
		{ account: true },
		{ generation: null },
		{ stop: true },
		{ phase: "failed" },
		{ runId: "run_1123456789ab" },
		{ branch: "other" },
	]) {
		expect(() => validateObservation(p, { ...ok, ...change })).toThrow();
	}
});
