import { expect } from "bun:test";
import { copyFile, mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import type { CoreV1Api, V1Container, V1Pod } from "@kubernetes/client-node";
import { injectWarrenCallbackEnv } from "../../../src/runs/spawn/callback-env.ts";
import type { RunSpec } from "../../../src/runtime/contract.ts";
import { readLines } from "../../../src/runtime/k8s/agent-io.ts";
import type { FinalizeCoordinator } from "../../../src/runtime/k8s/finalize-coordinator.ts";
import type { LogFollowFn } from "../../../src/runtime/k8s/log-stream.ts";
import { SEED_MANIFEST_KEY } from "../../../src/runtime/k8s/pod-spec.ts";
import { K8sProvider } from "../../../src/runtime/k8s/provider.ts";
import { runGitOrThrow } from "../../../src/workspace/git/exec.ts";

const image = `warren-synthetic@sha256:${"a".repeat(64)}`;
const source = join(import.meta.dir, "..");
const repo = join(source, "../..");

function values(container: V1Container) {
	const env: Record<string, string> = {};
	for (const v of container.env ?? []) {
		if (v.value !== undefined) env[v.name] = v.value;
		else expect(v.valueFrom?.secretKeyRef?.optional).toBe(true);
	}
	return env;
}

function launch(cwd: string, command: string[], env: Record<string, string>) {
	return Bun.spawn(command, {
		cwd,
		env,
		stdout: "pipe",
		stderr: "pipe",
		stdin: "ignore",
		timeout: 15000,
		killSignal: "SIGKILL", // A timeout must not impersonate the cancellation signal.
	});
}

export class LocalPod {
	readonly app: string;
	readonly origin: string;
	readonly env: Record<string, string>;
	url = "";
	pod?: V1Pod;
	dispatches = 0;
	cancelSignals = 0;
	readonly workers: ReturnType<typeof launch>[] = [];
	readonly logs: string[][] = [];
	readonly errors: Promise<string>[] = [];
	private workspaces = 0;
	constructor(
		readonly root: string,
		readonly secret: string,
		readonly cancelSignal: "SIGTERM" | "SIGINT",
	) {
		this.app = join(root, "app");
		this.origin = join(root, "origin.git");
		this.env = {
			PATH: process.env.PATH ?? "",
			HOME: root,
			GIT_ALLOW_PROTOCOL: "file",
			GIT_CONFIG_NOSYSTEM: "1",
			GIT_CEILING_DIRECTORIES: root,
			GIT_TERMINAL_PROMPT: "0",
			GIT_AUTHOR_NAME: "Fixture",
			GIT_AUTHOR_EMAIL: "fixture@warren.invalid",
			GIT_COMMITTER_NAME: "Fixture",
			GIT_COMMITTER_EMAIL: "fixture@warren.invalid",
		};
	}
	async git(cwd: string, ...args: string[]) {
		return (await runGitOrThrow(args, { cwd, env: this.env })).stdout;
	}
	async prepare(project: string, mode: string) {
		await mkdir(this.app);
		await copyFile(join(repo, "package.json"), join(this.root, "package.json"));
		await symlink(join(repo, "src"), join(this.root, "src"));
		await copyFile(join(source, "agent-package"), join(this.app, "package.json"));
		for (const path of ["worker.ts", "child.ts"])
			await symlink(join(source, path), join(this.app, path));
		await Bun.write(join(project, "synthetic-mode"), mode);
		await this.git(project, "add", "synthetic-mode");
		await this.git(project, "commit", "-qm", "Seed disposable fixture");
		await this.git(this.root, "clone", "--bare", project, this.origin);
		await mkdir(join(this.origin, "synthetic-worker"));
		await Bun.write(join(this.origin, "synthetic-worker/enabled"), "disposable\n");
	}
	async initialize() {
		const init = this.pod?.spec?.initContainers?.[0];
		const agent = this.pod?.spec?.containers[0];
		if (!agent || !init) throw new Error("missing run pod");
		expect(agent.image).toBe(image);
		for (const container of [init, agent]) {
			expect(container.securityContext).toMatchObject({
				runAsUser: 1000,
				runAsGroup: 1000,
				allowPrivilegeEscalation: false,
				runAsNonRoot: true,
			});
			expect(container.securityContext?.capabilities).toEqual({ drop: ["ALL"] });
		}
		expect(agent.command).toEqual(["bun", "run", "agent:run"]);
		expect(init.command).toEqual(["bun", "run", "workspace:init"]);
		const path = join(this.root, `checkout-${++this.workspaces}`);
		const initEnv = values(init);
		expect(initEnv.WARREN_REPO_URL).toBe(this.origin);
		if (initEnv.WARREN_SEED_MANIFEST)
			initEnv.WARREN_SEED_MANIFEST = join(this.root, SEED_MANIFEST_KEY);
		const proc = launch(this.root, init.command ?? [], {
			...this.env,
			...initEnv,
			WARREN_WORKSPACE_PATH: path,
		});
		if ((await proc.exited) !== 0) throw new Error(await new Response(proc.stderr).text());
		const env = values(agent);
		expect(env.WARREN_WORKSPACE_PATH).toBe(initEnv.WARREN_WORKSPACE_PATH);
		expect(env.WARREN_API_URL).toBe("http://warren.warren-dev.svc.cluster.local:8080");
		expect(env.WARREN_AGENT_RUN_AS_UID).toBeUndefined();
		expect(env.WARREN_AGENT_RUN_AS_GID).toBeUndefined();
		expect(env.WARREN_WORKSPACE_PATH).toBe("/workspace");
		return {
			...this.env,
			...env,
			WARREN_WORKSPACE_PATH: path,
			WARREN_API_URL: this.url,
			WARREN_FINALIZE_POLL_INTERVAL_MS: "20",
			WARREN_FINALIZE_MAX_WAIT_MS: "5000",
		};
	}
	start(env: Record<string, string>) {
		const worker = launch(this.app, this.pod?.spec?.containers[0]?.command ?? [], env);
		this.workers.push(worker);
		this.errors.push(new Response(worker.stderr).text());
		return worker;
	}
	private readonly follow: LogFollowFn = async (_params, onData, onDone) => {
		const streams = this.workers.map(async (worker) => {
			const log: string[] = [];
			this.logs.push(log);
			for await (const line of readLines(worker.stdout)) {
				log.push(line);
				onData(`${new Date().toISOString()} ${line}\n`);
			}
		});
		void Promise.all(streams).then(() => onDone(undefined), onDone);
		return { abort: () => {} };
	};
	provider(coordinator: FinalizeCoordinator, contend: boolean) {
		const api = {
			createNamespacedConfigMap: async ({ body }: { body: { data: Record<string, string> } }) => {
				const manifest = body.data[SEED_MANIFEST_KEY];
				if (!manifest) throw new Error("missing seed manifest");
				await Bun.write(join(this.root, SEED_MANIFEST_KEY), manifest);
			},
			createNamespacedPod: async ({ body }: { body: V1Pod }) => {
				this.dispatches++;
				this.pod = {
					...body,
					metadata: { ...body.metadata, uid: crypto.randomUUID() },
					status: { phase: "Running" },
				};
				const first = await this.initialize();
				const second = contend ? await this.initialize() : undefined;
				this.start(first);
				if (second) this.start(second);
				return this.pod;
			},
			listNamespacedPod: async () => ({ items: this.pod ? [this.pod] : [] }),
			listNamespacedConfigMap: async () => ({ items: [] }),
			deleteNamespacedPod: async ({ gracePeriodSeconds }: { gracePeriodSeconds: number }) => {
				if (!gracePeriodSeconds) return;
				for (const worker of this.workers) {
					if (worker.exitCode !== null) continue;
					worker.kill(this.cancelSignal);
					this.cancelSignals++;
				}
			},
		};
		const secret = this.secret;
		// Isolate the test signer from the server process environment.
		class FixtureProvider extends K8sProvider {
			override create(spec: RunSpec) {
				const env: Record<string, string> = {};
				injectWarrenCallbackEnv(env, { WARREN_API_TOKEN: secret }, spec.runId);
				return super.create({ ...spec, env });
			}
		}
		return new FixtureProvider({
			coreApi: () => api as unknown as CoreV1Api,
			logFollow: this.follow,
			serverEnv: {
				WARREN_K8S_AGENT_IMAGE: image,
				WARREN_K8S_CALLBACK_NAMESPACE: "warren-dev",
				WARREN_K8S_AGENT_UID_DROP: "0",
			},
			podMemorySampler: async () => undefined,
			finalizeTimeoutMs: 5000,
			finalizeCoordinator: coordinator,
		});
	}
	async stop() {
		for (const p of this.workers) if (p.exitCode === null) p.kill();
		await Promise.all(this.workers.map((p) => p.exited));
	}
}
