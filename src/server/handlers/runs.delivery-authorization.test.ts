/**
 * Governed delivery over HTTP (docs/design/governed-delivery.md): `POST /runs`
 * `delivery` parsing and persistence, the operator-only
 * `POST` / `DELETE /runs/:id/delivery-authorization` surface with its status
 * mapping, and the run-scoped callback token's 403 on both methods.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, type WarrenDb } from "../../db/client.ts";
import { createRepos, type Repos } from "../../db/repos/index.ts";
import { createHmacRunTokenMinter } from "../../runs/spawn/run-token.ts";
import type { FakeProviderCall } from "../../runtime/fake/fake-provider.ts";
import { bearerAuth, NO_AUTH, runScopedAuth } from "../auth.ts";
import { startServer } from "../server.ts";
import type { BridgeRegistry, ServeHandle } from "../types.ts";
import { depsFor, makeSandboxClient, silentLogger, tcpUrl } from "./runs.test-helpers.ts";

const SECRET = "tok_operator_secret_delivery";
const SHA = "0123456789abcdef0123456789abcdef01234567";

let db: WarrenDb;
let repos: Repos;
let projectId: string;
let handle: ServeHandle | null = null;
let calls: FakeProviderCall[];

const bridges: BridgeRegistry = { start: () => {}, stopAll: async () => {}, size: () => 0 };

beforeEach(async () => {
	db = await openDatabase({ path: ":memory:" });
	repos = createRepos(db);
	await repos.agents.upsert({
		name: "refactor-bot",
		renderedJson: {
			name: "refactor-bot",
			version: 1,
			sections: { system: "you are refactor-bot" },
			resolvedFrom: [],
			frontmatter: {},
		},
	});
	const localPath = await mkdtemp(join(tmpdir(), "warren-delivery-proj-"));
	const project = await repos.projects.create({
		gitUrl: "https://github.com/x/y.git",
		localPath,
		defaultBranch: "main",
	});
	projectId = project.id;
});

afterEach(async () => {
	if (handle) {
		await handle.stop();
		handle = null;
	}
	await db.close();
});

async function boot(auth = NO_AUTH): Promise<string> {
	const ws = await mkdtemp(join(tmpdir(), "warren-delivery-ws-"));
	calls = [];
	const provider = makeSandboxClient(
		{ sandboxId: "bur_dlv000000000", sandboxRunId: "run_dlvrun000000", workspacePath: ws },
		calls,
	);
	const deps = await depsFor(repos, provider, bridges);
	handle = startServer(deps, {
		transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
		auth,
		logger: silentLogger,
		runActivityCheck: async () => true,
	});
	return tcpUrl(handle);
}

function req(
	base: string,
	method: string,
	path: string,
	body?: unknown,
	token?: string,
): Promise<Response> {
	return fetch(`${base}${path}`, {
		method,
		headers: {
			"content-type": "application/json",
			...(token !== undefined ? { authorization: `Bearer ${token}` } : {}),
		},
		...(body !== undefined ? { body: JSON.stringify(body) } : {}),
	});
}

async function dispatch(
	base: string,
	extra: Record<string, unknown> = {},
	token?: string,
): Promise<Response> {
	return req(
		base,
		"POST",
		"/runs",
		{ agent: "refactor-bot", project: projectId, prompt: "p", ...extra },
		token,
	);
}

function sandboxEnv(): Record<string, string> {
	const up = calls.find((c) => c.method === "POST" && c.path === "/sandboxes");
	return ((up?.body as { env?: Record<string, string> } | undefined)?.env ?? {}) as Record<
		string,
		string
	>;
}

describe("POST /runs — delivery field", () => {
	test("governed persists, echoes and marks the run env", async () => {
		const base = await boot();
		const res = await dispatch(base, { delivery: { mode: "governed" } });
		expect(res.status).toBe(201);
		const body = (await res.json()) as { run: { id: string; deliveryMode: string } };
		expect(body.run.deliveryMode).toBe("governed");
		expect((await repos.runs.require(body.run.id)).deliveryMode).toBe("governed");
		const detail = (await (await req(base, "GET", `/runs/${body.run.id}`)).json()) as {
			run: { deliveryMode: string };
		};
		expect(detail.run.deliveryMode).toBe("governed");
		expect(sandboxEnv().WARREN_DELIVERY_MODE).toBe("governed");
	});

	test("absent delivery dispatches standard with no delivery env", async () => {
		const base = await boot();
		const res = await dispatch(base);
		expect(res.status).toBe(201);
		const body = (await res.json()) as { run: { id: string; deliveryMode: string } };
		expect(body.run.deliveryMode).toBe("standard");
		expect(sandboxEnv().WARREN_DELIVERY_MODE).toBeUndefined();
	});

	test("an unknown mode, an extra key and a non-object are 400s", async () => {
		const base = await boot();
		for (const delivery of [{ mode: "yolo" }, { mode: "governed", commit: SHA }, "governed", [1]]) {
			expect((await dispatch(base, { delivery })).status).toBe(400);
		}
		// Refused at the HTTP boundary: no provider create was attempted.
		expect(calls.some((c) => c.path === "/sandboxes")).toBe(false);
	});

	test("a governed run targeting the default branch is refused", async () => {
		const base = await boot();
		const res = await dispatch(base, { delivery: { mode: "governed" }, targetBranch: "main" });
		expect(res.status).toBe(400);
	});
});

describe("delivery-authorization routes", () => {
	async function governedRun(base: string): Promise<{ id: string; branch: string }> {
		const res = await dispatch(base, { delivery: { mode: "governed" } });
		const { run } = (await res.json()) as { run: { id: string } };
		const row = await repos.runs.require(run.id);
		if (row.branch === null) throw new Error("dispatch pinned no branch");
		return { id: run.id, branch: row.branch };
	}

	test("POST binds, replays, and DELETE revokes", async () => {
		const base = await boot();
		const run = await governedRun(base);
		const path = `/runs/${run.id}/delivery-authorization`;
		const first = await req(base, "POST", path, { commit: SHA, branch: run.branch, openPr: true });
		expect(first.status).toBe(200);
		const body = (await first.json()) as {
			run: { id: string; deliveryAuthorization: { commit: string } };
			authorization: { commit: string; branch: string; openPr: boolean };
			replayed: boolean;
		};
		expect(body.replayed).toBe(false);
		expect(body.authorization).toMatchObject({ commit: SHA, branch: run.branch, openPr: true });
		expect(body.run.deliveryAuthorization.commit).toBe(SHA);

		const again = await req(base, "POST", path, { commit: SHA, branch: run.branch, openPr: true });
		expect(((await again.json()) as { replayed: boolean }).replayed).toBe(true);

		const del = await req(base, "DELETE", path);
		expect(del.status).toBe(200);
		expect(((await del.json()) as { revoked: boolean }).revoked).toBe(true);
		expect((await repos.runs.require(run.id)).deliveryAuthorization).toBeNull();
	});

	test("maps malformed bodies and branch mismatch to 400, unknown runs to 404", async () => {
		const base = await boot();
		const run = await governedRun(base);
		const path = `/runs/${run.id}/delivery-authorization`;
		expect((await req(base, "POST", path, { commit: "abc", branch: run.branch })).status).toBe(400);
		expect((await req(base, "POST", path, { commit: SHA, branch: "nope" })).status).toBe(400);
		// A misspelled lease key is refused, never silently ignored.
		const typo = { commit: SHA, branch: run.branch, expectedRemoteShaa: null };
		expect((await req(base, "POST", path, typo)).status).toBe(400);
		expect((await repos.runs.require(run.id)).deliveryAuthorization).toBeNull();
		const missing = "/runs/run_missing00000/delivery-authorization";
		expect((await req(base, "POST", missing, { commit: SHA, branch: "x" })).status).toBe(404);
		expect((await req(base, "DELETE", missing)).status).toBe(404);
	});

	test("maps a standard run and an ended agent to 409", async () => {
		const base = await boot();
		const res = await dispatch(base);
		const { run } = (await res.json()) as { run: { id: string } };
		const branch = (await repos.runs.require(run.id)).branch ?? "x";
		const standardPath = `/runs/${run.id}/delivery-authorization`;
		expect((await req(base, "POST", standardPath, { commit: SHA, branch })).status).toBe(409);

		const governed = await governedRun(base);
		await repos.runs.markRunning(governed.id);
		await repos.runs.markAgentEnded(governed.id);
		const path = `/runs/${governed.id}/delivery-authorization`;
		expect((await req(base, "POST", path, { commit: SHA, branch: governed.branch })).status).toBe(
			409,
		);
		expect((await req(base, "DELETE", path)).status).toBe(409);
	});

	test("a run-scoped callback token gets 403 on both methods", async () => {
		const base = await boot(runScopedAuth(bearerAuth(SECRET), SECRET));
		const res = await dispatch(base, { delivery: { mode: "governed" } }, SECRET);
		const { run } = (await res.json()) as { run: { id: string } };
		const branch = (await repos.runs.require(run.id)).branch ?? "x";
		const scoped = createHmacRunTokenMinter(SECRET).mint(run.id);
		const path = `/runs/${run.id}/delivery-authorization`;
		expect((await req(base, "POST", path, { commit: SHA, branch }, scoped)).status).toBe(403);
		expect((await req(base, "DELETE", path, undefined, scoped)).status).toBe(403);
		expect((await repos.runs.require(run.id)).deliveryAuthorization).toBeNull();
		// The operator credential still reaches the route.
		expect((await req(base, "POST", path, { commit: SHA, branch }, SECRET)).status).toBe(200);
	});
});
