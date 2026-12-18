import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { CoreV1Api } from "@kubernetes/client-node";
import { openDatabase } from "../../../src/db/client.ts";
import { createRepos } from "../../../src/db/repos/index.ts";
import { mintGitCredential } from "../../../src/forge/credentials.ts";
import { FakeForge } from "../../../src/forge/fake/fake-forge.ts";
import { cloneProjectRepo } from "../../../src/projects/clone.ts";
import { loadAutoOpenPrConfigFromEnv } from "../../../src/runs/pr.ts";
import { reapRun } from "../../../src/runs/reap/index.ts";
import { FakeProvider } from "../../../src/runtime/fake/fake-provider.ts";
import { FinalizeCoordinator } from "../../../src/runtime/k8s/finalize-coordinator.ts";
import { runFinalizeEntrypoint } from "../../../src/runtime/k8s/finalize-entrypoint.ts";
import { K8sProvider } from "../../../src/runtime/k8s/provider.ts";
import { bearerAuth, runScopedAuth } from "../../../src/server/auth.ts";
import { depsFor, silentLogger, tcpUrl } from "../../../src/server/handlers/runs.test-helpers.ts";
import { startServer } from "../../../src/server/server.ts";
import { rehearsal } from "./rehearse.ts";

const dir = resolve("deploy/upcloud/dev");
const gitUrl = "fake://synthetic/fixture";
const receipt = "synthetic-receipt.txt";
const branch = "warren/synthetic";

class Fixture {
	readonly root = mkdtempSync(join(tmpdir(), "uks-volume-"));
	readonly origin = join(this.root, "warren.git");
	readonly seed = join(this.root, "seed.git");
	readonly config = join(this.root, "gitconfig");
	readonly marker = join(this.origin, "synthetic-worker");
	readonly base: string;

	constructor() {
		for (const path of [this.origin, this.seed]) this.run(["sh", join(dir, "fixture.sh"), path]);
		rmSync(join(this.seed, "synthetic-worker"), { recursive: true });
		this.base = this.git(this.seed, "rev-parse", "main");
		this.git(
			this.root,
			"config",
			"--file",
			this.config,
			`url.file://${this.seed}.insteadOf`,
			gitUrl,
		);
	}
	[Symbol.dispose]() {
		rmSync(this.root, { recursive: true, force: true });
	}

	spawn(cmd: readonly string[], cwd = this.root, extra: Record<string, string | undefined> = {}) {
		const p = Bun.spawnSync([...cmd], {
			cwd,
			env: {
				PATH: process.env.PATH,
				HOME: this.root,
				GIT_CONFIG_SYSTEM: this.config,
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_ALLOW_PROTOCOL: "file",
				GIT_AUTHOR_NAME: "Synthetic",
				GIT_AUTHOR_EMAIL: "fixture@example.invalid",
				GIT_COMMITTER_NAME: "Synthetic",
				GIT_COMMITTER_EMAIL: "fixture@example.invalid",
				...extra,
			},
		});
		return { exitCode: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
	}
	run(cmd: string[], cwd = this.root, extra: Record<string, string> = {}) {
		const p = this.spawn(cmd, cwd, extra);
		if (p.exitCode !== 0) throw new Error(`${cmd[0]} failed: ${p.stderr}`);
		return p.stdout.trim();
	}
	git(cwd: string, ...args: string[]) {
		return this.run(["git", ...args], cwd);
	}
	clone(name: string) {
		const ws = join(this.root, name);
		this.run(
			[process.execPath, "--no-env-file", "src/runtime/k8s/workspace-init.ts"],
			process.cwd(),
			{
				WARREN_REPO_URL: this.origin,
				WARREN_GIT_TOKEN: "fake-credential",
				WARREN_BASE_BRANCH: "main",
				WARREN_BRANCH: branch,
				WARREN_WORKSPACE_PATH: ws,
			},
		);
		expect(this.git(ws, "branch", "--show-current")).toBe(branch);
		expect(this.git(ws, "rev-parse", "HEAD")).toBe(this.base);
		expect(this.git(ws, "remote", "get-url", "--all", "origin")).toBe(this.origin);
		expect(this.git(ws, "remote", "get-url", "--push", "--all", "origin")).toBe(this.origin);
		expect(this.git(ws, "ls-files", "synthetic-mode")).toBe("synthetic-mode");
		expect(readFileSync(join(ws, "synthetic-mode"), "utf8")).toBe("success\n");
		expect(readFileSync(join(this.marker, "enabled"), "utf8")).toBe("disposable\n");
		return ws;
	}
	claim(id: string) {
		mkdirSync(join(this.marker, id));
	}
	verify(id: string) {
		return this.run(["bash", join(dir, "verify-receipt.sh"), this.origin, id, branch, this.base]);
	}
}

test("sequential run delivers through scoped finalize and reap without control access to pushed refs", async () => {
	using f = new Fixture();
	expect(() => f.run(["sh", join(dir, "fixture.sh"), f.origin])).toThrow();
	const forge = new FakeForge();
	const clone = await cloneProjectRepo({
		config: { root: f.root, gitBinary: "git" },
		gitUrl,
		owner: "synthetic",
		name: "fixture",
		gitCredential: await mintGitCredential(forge, gitUrl),
		spawn: async (cmd, opts) => f.spawn(cmd, opts.cwd, opts.env),
	});
	expect(f.git(clone.localPath, "rev-parse", "HEAD")).toBe(f.base);
	const db = await openDatabase({ path: ":memory:" });
	try {
		const repos = createRepos(db);
		const project = await repos.projects.create({ gitUrl, ...clone });
		await repos.agents.upsert({
			name: "synthetic",
			renderedJson: { sections: { system: "test" } },
		});
		const { id } = await repos.runs.create({
			agentName: "synthetic",
			projectId: project.id,
			prompt: "test",
			renderedAgentJson: {},
			trigger: "manual",
			sandboxId: "pod",
			sandboxRunId: "local",
		});
		await repos.runs.markRunning(id);
		const { pod, serverEnv } = await rehearsal(readFileSync(join(dir, "example.txt"), "utf8"), id);
		const ws = f.clone("first");
		f.claim(id);
		writeFileSync(join(ws, receipt), `completed ${id}\n`);
		f.git(ws, "add", receipt);
		f.git(ws, "commit", "-qm", "receipt");
		const api = {
			listNamespacedPod: async () => ({ items: [pod] }),
			deleteNamespacedPod: async () => rmSync(ws, { recursive: true }),
			listNamespacedConfigMap: async () => ({ items: [] }),
		} as unknown as CoreV1Api;
		const finalizeCoordinator = new FinalizeCoordinator();
		const runtimeProvider = new K8sProvider({
			serverEnv,
			coreApi: () => api,
			finalizeCoordinator,
			finalizeTimeoutMs: 3000,
			podMemorySampler: async () => undefined,
		});
		const deps = await depsFor(repos, new FakeProvider(), undefined, { finalizeCoordinator });
		const server = startServer(
			{ ...deps, runtimeProvider },
			{
				transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
				logger: silentLogger,
				auth: runScopedAuth(bearerAuth("fixture"), "fixture"),
				runActivityCheck: async (runId) => runId === id,
			},
		);
		try {
			const token = pod.spec?.containers[0]?.env?.find((e) => e.name === "WARREN_API_TOKEN")?.value;
			const url = tcpUrl(server);
			const cross = await fetch(`${url}/runs/run_other/finalize-intent`, {
				headers: { authorization: `Bearer ${token}` },
			});
			expect(cross.ok).toBeFalse();
			let missed = false;
			const [result, delivered] = await Promise.all([
				reapRun({
					runId: id,
					outcome: "succeeded",
					repos,
					broker: deps.broker,
					runtimeProvider,
					forge,
					autoOpenPr: loadAutoOpenPrConfigFromEnv(serverEnv),
					exec: {
						run: async (cmd, args, opts) => {
							const proc = f.spawn([cmd, ...args], opts.cwd, opts.env);
							if (proc.exitCode !== 0) {
								if (
									args[0] === "fetch" &&
									args.includes(gitUrl) &&
									args.some((a) => a.startsWith(`${branch}:refs/warren/outcome-facts/`))
								)
									missed = true;
								throw new Error(proc.stderr);
							}
							return proc;
						},
					},
				}),
				runFinalizeEntrypoint(
					{
						WARREN_API_URL: url,
						WARREN_API_TOKEN: token,
						WARREN_RUN_ID: id,
						WARREN_WORKSPACE_PATH: ws,
						WARREN_FINALIZE_POLL_INTERVAL_MS: "10",
						WARREN_FINALIZE_MAX_WAIT_MS: "3000",
						WARREN_FINALIZE_POST_MAX_ATTEMPTS: "1",
					},
					{
						git: async (args, opts) => f.spawn(["git", ...args], opts?.cwd, opts?.env),
						log: () => {},
					},
				),
			]);
			expect(delivered).toBeTrue();
			expect(result).toMatchObject({
				state: "succeeded",
				branchPushed: true,
				commitsAhead: 1,
				prUrl: null,
				errors: [],
			});
			expect(missed).toBeTrue();
			expect(await repos.runs.get(id)).toMatchObject({
				state: "succeeded",
				commitsAhead: 1,
				baseSha: null,
				filesChanged: null,
				insertions: null,
				deletions: null,
			});
		} finally {
			await server.stop();
		}
		expect(existsSync(ws)).toBeFalse();
		expect(f.git(f.seed, "branch", "--list", branch)).toBe("");
		expect(f.verify(id)).toContain(id);
		f.clone("retry");
		expect(() => f.claim(id)).toThrow(/EEXIST/);
	} finally {
		await db.close();
	}
});

test("detached verification rejects wrong receipt bytes, path, claim or parent", () => {
	using f = new Fixture();
	const id = "run_offline";
	f.claim(id);
	const ws = f.clone("mutations");
	const valid = "completed run_offline\n";
	const heads: string[] = [];
	for (const data of [
		"completed run_wrong\n",
		"completed  run_offline\n",
		valid.trimEnd(),
		`${valid}\n`,
		"completed run_offline\r\n",
		null,
		"misplaced",
		valid,
	]) {
		f.git(ws, "reset", "--hard", f.base);
		if (data !== null)
			writeFileSync(
				join(ws, data === "misplaced" ? "other.txt" : receipt),
				data === "misplaced" ? valid : data,
			);
		f.git(ws, "add", "-A");
		f.git(ws, "commit", "--allow-empty", "-qm", "fixture");
		f.git(ws, "push", "origin", `HEAD:refs/heads/mutation-${heads.length}`);
		heads.push(f.git(ws, "rev-parse", "HEAD"));
	}
	f.git(ws, "commit", "--allow-empty", "-qm", "wrong parent");
	f.git(ws, "push", "origin", "HEAD");
	rmSync(ws, { recursive: true });
	expect(() => f.verify(id)).toThrow();
	const good = heads.pop();
	for (const head of heads) {
		f.git(f.origin, "update-ref", `refs/heads/${branch}`, head);
		expect(() => f.verify(id)).toThrow();
	}
	if (!good) throw new Error("missing positive control");
	f.git(f.origin, "update-ref", `refs/heads/${branch}`, good);
	expect(f.verify(id)).toContain(good);
	rmSync(join(f.marker, id), { recursive: true });
	expect(() => f.verify(id)).toThrow();
});
