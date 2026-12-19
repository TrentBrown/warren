// Test image only. Never delegate to a registered adapter or interpret the prompt.
import { mkdir, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { DEFAULT_RUNTIME_ID } from "../../src/registry/schema.ts";
import { isRunScopedToken } from "../../src/runs/spawn/run-token.ts";
import type { AgentRuntimeAdapter } from "../../src/runtime/adapters/index.ts";
import {
	parseAgentEntrypointEnv,
	runAgentEntrypoint,
} from "../../src/runtime/k8s/agent-entrypoint.ts";
import type { FinalizeHttp } from "../../src/runtime/k8s/finalize-entrypoint.ts";
import { privateIp, secureRequest } from "../../src/runtime/remote/https.ts";
import { runGitOrThrow } from "../../src/workspace/git/exec.ts";

async function git(cwd: string, ...args: string[]) {
	return (await runGitOrThrow(args, { cwd })).stdout.trimEnd();
}

async function claim(cwd: string, runId: string) {
	const origin = await git(cwd, "remote", "get-url", "--all", "origin");
	const push = await git(cwd, "remote", "get-url", "--push", "--all", "origin");
	if (!isAbsolute(origin) || origin.includes("\n") || push !== origin) {
		throw new Error("expected one local fixture origin");
	}
	const marker = join(origin, "synthetic-worker");
	if (
		(await git(origin, "rev-parse", "--is-bare-repository")) !== "true" ||
		(await readFile(join(marker, "enabled"), "utf8")) !== "disposable\n"
	) {
		throw new Error("unmarked fixture");
	}
	// Shared with other clones. Keep the claim even if the owner crashes.
	await mkdir(join(marker, runId));
}

// Keep the test HTTP boundary local even if an endpoint redirects.
async function callback(url: string, token: string, body?: unknown) {
	const ca = process.env.WARREN_CALLBACK_CA;
	if (ca) {
		// A callback can queue behind a pod read and a telemetry sample, then verify its UID.
		const response = await secureRequest(
			url,
			ca,
			token,
			body === undefined ? "GET" : "POST",
			body,
			20000,
		);
		return { status: response.status, body: JSON.parse(response.text) };
	}
	const response = await fetch(url, {
		method: body === undefined ? "GET" : "POST",
		headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(5000),
		redirect: "error",
	});
	return { status: response.status, body: await response.json() };
}
const http: FinalizeHttp = { get: callback, post: callback };

function configuration() {
	const env = parseAgentEntrypointEnv(process.env);
	if (
		!/^run_[a-z0-9]+$/i.test(env.runId) ||
		env.runtimeId !== DEFAULT_RUNTIME_ID ||
		!env.apiToken ||
		!env.apiUrl ||
		!isAbsolute(env.workspacePath)
	) {
		throw new Error("invalid synthetic worker configuration");
	}
	// Shaped tokens never fall through to operator auth. Warren verifies
	// signature, run binding and liveness when the inbox request arrives.
	if (!isRunScopedToken(env.apiToken)) throw new Error("expected a run-scoped callback token");
	const url = new URL(env.apiUrl);
	if (
		process.env.WARREN_CALLBACK_CA !== undefined ||
		process.env.WARREN_FIXTURE_BASE !== undefined
	) {
		if (
			!process.env.WARREN_CALLBACK_CA ||
			!/^[a-f0-9]{40}$/.test(process.env.WARREN_FIXTURE_BASE ?? "") ||
			url.protocol !== "https:" ||
			(url.hostname !== "127.0.0.1" && url.port !== "8443") ||
			url.origin !== env.apiUrl ||
			(!privateIp(url.hostname) && url.hostname !== "127.0.0.1")
		)
			throw new Error("expected private TLS callback and pinned fixture");
		return env;
	}
	if (
		url.protocol !== "http:" ||
		url.origin !== env.apiUrl ||
		!(url.hostname === "127.0.0.1" || url.hostname.endsWith(".svc.cluster.local"))
	) {
		throw new Error("expected a local Warren callback");
	}
	return env;
}

async function main() {
	process.env.GIT_ALLOW_PROTOCOL = "file";
	process.env.GIT_TERMINAL_PROMPT = "0";
	const env = configuration();
	const cwd = env.workspacePath;
	if (
		process.env.WARREN_FIXTURE_BASE &&
		(await git(cwd, "rev-parse", "HEAD")) !== process.env.WARREN_FIXTURE_BASE
	)
		throw new Error("unexpected fixture base");
	const mode = (await readFile(join(cwd, "synthetic-mode"), "utf8")).trim();
	if (mode !== "success" && mode !== "failure" && mode !== "wait") {
		throw new Error("unknown synthetic mode");
	}
	const branch = await git(cwd, "branch", "--show-current");
	if (
		!branch ||
		!process.env.WARREN_BASE_BRANCH ||
		branch !== process.env.WARREN_BRANCH ||
		branch === process.env.WARREN_BASE_BRANCH
	) {
		throw new Error("expected the initialized run branch");
	}
	await claim(cwd, env.runId);

	// Warren normally tolerates a missed inbox poll. A synthetic job must
	// establish a live authenticated callback before writing a receipt.
	let admitted = false;
	const adapter: AgentRuntimeAdapter = {
		runtimeId: DEFAULT_RUNTIME_ID,
		harnessStatePrefixes: [],
		terminalErrorEnvelopeTypes: [],
		buildSpawnCommand: () => {
			if (!admitted) throw new Error("inbox callback rejected");
			return {
				argv: [
					process.execPath,
					"--no-env-file",
					join(import.meta.dir, "child.ts"),
					mode,
					env.runId,
				],
			};
		},
		parseEvents: (line) => [{ kind: "text", stream: "stdout", payload: { text: line } }],
	};
	return runAgentEntrypoint(process.env, {
		http: {
			get: async (url, token) => {
				const result = await http.get(url, token);
				admitted = result.status === 200;
				return result;
			},
		},
		finalize: { http },
		registry: { get: (id) => (id === adapter.runtimeId ? adapter : undefined) },
		registerCancelSignal: (handler) => {
			process.on("SIGTERM", () => handler("SIGTERM"));
			process.on("SIGINT", () => handler("SIGINT"));
		},
	});
}

if (import.meta.main) {
	try {
		process.exit(await main());
	} catch (error) {
		console.error(
			"synthetic worker refused:",
			error instanceof Error ? error.message : "setup failed",
		);
		process.exit(1);
	}
}
