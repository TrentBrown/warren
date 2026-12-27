import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { V1Container, V1Pod } from "@kubernetes/client-node";
import { generateId } from "../../../src/core/ids.ts";
import { readLines } from "../../../src/runtime/k8s/agent-io.ts";
import type { WorkerApi } from "../../../src/runtime/remote/client.ts";
import type { RemoteConfig } from "../../../src/runtime/remote/profile.ts";
import { LocalPod } from "./pod.ts";

export function tlsFixture(root: string, ip = "127.0.0.1") {
	const key = join(root, "key.pem"),
		cert = join(root, "cert.pem");
	const proc = Bun.spawnSync(
		[
			"openssl",
			"req",
			"-x509",
			"-newkey",
			"ec",
			"-pkeyopt",
			"ec_paramgen_curve:prime256v1",
			"-nodes",
			"-days",
			"1",
			"-subj",
			"/CN=fixture",
			"-addext",
			`subjectAltName=IP:${ip}`,
			"-addext",
			"basicConstraints=critical,CA:TRUE",
			"-keyout",
			key,
			"-out",
			cert,
		],
		{ env: { PATH: process.env.PATH } },
	);
	expect(proc.exitCode).toBe(0);
	return { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
}
export function testConfig(): RemoteConfig {
	return {
		contract: {
			runId: generateId("run"),
			callbackIp: "10.0.0.8",
			base: "a".repeat(40),
			callbackCa: "public-ca",
			init: `example.invalid/warren-workspace-init@sha256:${"1".repeat(64)}`,
			worker: `example.invalid/warren-synthetic@sha256:${"2".repeat(64)}`,
		},
		apiIp: "10.0.0.7",
		apiPort: 443,
		apiCa: "other",
		apiToken: crypto.randomUUID(),
		signingKey: "a".repeat(64),
		cert: "unused",
		key: "unused",
		admit: true,
	};
}
export function values(c?: V1Container) {
	return Object.fromEntries((c?.env ?? []).map((e) => [e.name, e.value ?? ""]));
}
export class ExternalApi implements WorkerApi {
	current: V1Pod | null = null;
	created = 0;
	removed = 0;
	outage = false;
	lostResponse = false;
	output: string[] = [];
	async create(pod: V1Pod) {
		this.created++;
		this.current = {
			...pod,
			metadata: { ...pod.metadata, uid: "original" },
			status: { phase: "Running" },
		};
		if (this.lostResponse) throw new Error("response lost");
		return this.current;
	}
	async read() {
		if (this.outage) throw new Error("unavailable");
		return this.current;
	}
	async remove(uid: string) {
		expect(uid).toBe("original");
		this.removed++;
		this.current = null;
	}
	async logs() {
		return this.output.join("\n");
	}
	async metrics() {
		return {
			metadata: { name: this.current?.metadata?.name },
			containers: [{ name: "agent", usage: { memory: "43Mi", cpu: "13m" } }],
		};
	}
}

export class ExternalPod extends LocalPod {
	async launch(pod: V1Pod, url: string, session?: () => boolean) {
		this.pod = pod;
		const init = pod.spec?.initContainers?.[0];
		const agent = pod.spec?.containers[0];
		if (!init?.command || !agent) throw new Error("missing commands");
		const workspace = join(this.root, "workspace");
		expect(values(init).WARREN_REPO_URL).toBe("/fixtures/warren.git");
		const env = {
			...this.env,
			...values(init),
			WARREN_REPO_URL: this.origin,
			WARREN_WORKSPACE_PATH: workspace,
		};
		const proc = Bun.spawn(init.command, { cwd: this.root, env, stderr: "pipe", stdout: "pipe" });
		if ((await proc.exited) !== 0) throw new Error(await new Response(proc.stderr).text());
		if (pod.spec?.initContainers?.[1] && !session?.()) throw new Error("Interactive init failed");
		return this.start({
			...this.env,
			...values(agent),
			WARREN_API_URL: url,
			WARREN_WORKSPACE_PATH: workspace,
			WARREN_FINALIZE_MAX_WAIT_MS: "500",
			WARREN_SALVAGE_MAX_WAIT_MS: "1",
			WARREN_FINALIZE_POLL_INTERVAL_MS: "50",
			WARREN_FINALIZE_POST_MAX_ATTEMPTS: "1",
		});
	}
	async capture(worker: ReturnType<LocalPod["start"]>, api: ExternalApi) {
		for await (const line of readLines(worker.stdout)) api.output.push(line);
	}
}
