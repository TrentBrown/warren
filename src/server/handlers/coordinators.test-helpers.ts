/**
 * Shared fixtures for the coordinator handler suites
 * (docs/design/coordinators.md): a real server on the test dialect (SQLite,
 * or Postgres under WARREN_TEST_DIALECT=postgres) on an
 * ephemeral port with the FakeProvider dispatch seam, one registered agent
 * and project, and JSON request helpers. The provider records every call,
 * so a suite can show that a refused dispatch spawned nothing.
 */

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRepos, type Repos } from "../../db/repos/index.ts";
import { withDb } from "../../db/testing.ts";
import { bearerAuth, NO_AUTH, publicReadAuth } from "../auth.ts";
import { startServer } from "../server.ts";
import type { AuthProvider, ServeHandle } from "../types.ts";
import { depsFor, makeSandboxClient, silentLogger, tcpUrl } from "./runs.test-helpers.ts";

export const COORDINATOR_TEST_TOKEN = "tok_coordinators_operator";
export const OPERATOR_HEADERS = { authorization: `Bearer ${COORDINATOR_TEST_TOKEN}` };

export interface CoordinatorServer {
	readonly base: string;
	readonly repos: Repos;
	readonly projectId: string;
	/** Every runtime-provider call the server made (method + path). */
	readonly providerCalls: { method: string; path: string; body: unknown }[];
	stop(): Promise<void>;
}

/** Auth for a suite: none, the operator bearer token, or the public spectator mode. */
export function coordinatorAuth(kind: "none" | "token" | "public"): AuthProvider {
	if (kind === "none") return NO_AUTH;
	const operator = bearerAuth(COORDINATOR_TEST_TOKEN);
	return kind === "public" ? publicReadAuth(operator) : operator;
}

export async function startCoordinatorServer(
	auth: AuthProvider = NO_AUTH,
): Promise<CoordinatorServer> {
	// The dialect follows WARREN_TEST_DIALECT, so the hosted ci-postgres job
	// runs these suites on Postgres too.
	const dbHandle = await withDb();
	const repos = createRepos(dbHandle.db);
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
	const project = await repos.projects.create({
		gitUrl: "https://github.com/x/y.git",
		localPath: await mkdtemp(join(tmpdir(), "warren-coord-proj-")),
		defaultBranch: "main",
	});
	const providerCalls: { method: string; path: string; body: unknown }[] = [];
	const provider = makeSandboxClient(
		{
			sandboxId: "bur_coord0000000",
			sandboxRunId: "run_coordrun0000",
			workspacePath: await mkdtemp(join(tmpdir(), "warren-coord-ws-")),
		},
		providerCalls,
	);
	// A clock that advances one second per read, so rows created back to back
	// get distinct, ordered timestamps.
	let tick = Date.parse("2026-12-07T10:00:00.000Z");
	const now = (): Date => {
		tick += 1000;
		return new Date(tick);
	};
	const deps = {
		...(await depsFor(repos, provider)),
		now,
		// The remote stand-in: answers the rescue branch existence probe
		// (warren-326f path) and the refresh rev-parse; everything else no-ops.
		spawn: async (cmd: readonly string[]) => {
			if (cmd.includes("ls-remote")) {
				const arg = cmd.find((part) => part.includes("warren/rescue/")) ?? "";
				const ref = arg.slice(arg.indexOf("warren/rescue/"));
				return { stdout: `abc123\trefs/heads/${ref}\n`, stderr: "", exitCode: 0 };
			}
			if (cmd[1] === "rev-parse") {
				return { stdout: "deadbeef".repeat(5), stderr: "", exitCode: 0 };
			}
			return { stdout: "", stderr: "", exitCode: 0 };
		},
	};
	const handle: ServeHandle = startServer(deps, {
		transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
		auth,
		logger: silentLogger,
	});
	return {
		base: tcpUrl(handle),
		repos,
		projectId: project.id,
		providerCalls,
		stop: async () => {
			await handle.stop();
			await dbHandle.close();
		},
	};
}

export interface Reply {
	readonly status: number;
	readonly body: Record<string, unknown>;
}

/** One JSON request; `body: undefined` sends no body at all. */
export async function call(
	base: string,
	path: string,
	init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Reply> {
	const res = await fetch(`${base}${path}`, {
		method: init.method ?? "GET",
		headers: {
			...(init.body !== undefined ? { "content-type": "application/json" } : {}),
			...(init.headers ?? {}),
		},
		...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
	});
	const text = await res.text();
	return { status: res.status, body: text.length > 0 ? JSON.parse(text) : {} };
}

/** Create a coordinator over HTTP and return its ID. */
export async function startCoordinator(
	server: CoordinatorServer,
	headers: Record<string, string> = {},
): Promise<string> {
	const reply = await call(server.base, "/coordinators", { method: "POST", headers });
	const coordinator = reply.body.coordinator as { id?: string } | undefined;
	if (reply.status !== 201 || coordinator?.id === undefined) {
		throw new Error(`coordinator create failed: ${reply.status} ${JSON.stringify(reply.body)}`);
	}
	return coordinator.id;
}

/** Dispatch a run over HTTP; `extra` is merged into the body. */
export function dispatch(
	server: CoordinatorServer,
	extra: Record<string, unknown> = {},
	headers: Record<string, string> = {},
): Promise<Reply> {
	return call(server.base, "/runs", {
		method: "POST",
		headers,
		body: { agent: "refactor-bot", project: server.projectId, prompt: "hello", ...extra },
	});
}
