import { expect, test } from "bun:test";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type {
	KubernetesObject,
	V1ConfigMap,
	V1Deployment,
	V1NetworkPolicy,
	V1PersistentVolumeClaim,
	V1ResourceQuota,
	V1Role,
	V1Service,
	V1ServiceAccount,
	V1ValidatingAdmissionPolicy,
	V1ValidatingAdmissionPolicyBinding,
} from "@kubernetes/client-node";
import { DEFAULT_RUNTIME_ID } from "../../../src/registry/schema.ts";
import { resource } from "../manifest.ts";
import { rehearsal } from "./rehearse.ts";
import { render } from "./render.ts";
import { callback, control, runs, settings } from "./settings.ts";

const dir = "deploy/upcloud/dev";
const example = readFileSync(`${dir}/example.txt`, "utf8");
const input = settings(example);
const docs: KubernetesObject[] = render([], example).items;
const deployment = (name: string) =>
	resource<V1Deployment>(docs, "Deployment", name, control).spec?.template.spec;
const server = deployment("warren")?.containers[0];
const db = deployment("postgres")?.containers[0];

test("independent two-worker example and closed Kubernetes surface", () => {
	const tf = readFileSync(`${dir}/two-workers.tfvars`, "utf8");
	expect(tf.trim()).toEndWith(
		'worker_groups = {\n  workers = { plan = "STARTER-4xCPU-16GB", min = 2, initial = 2, max = 2 }\n}',
	);
	expect([...new Set(docs.map((d) => d.kind))].sort()).toEqual([
		"ConfigMap",
		"Deployment",
		"MutatingAdmissionPolicy",
		"MutatingAdmissionPolicyBinding",
		"Namespace",
		"NetworkPolicy",
		"PersistentVolumeClaim",
		"ResourceQuota",
		"Role",
		"RoleBinding",
		"Service",
		"ServiceAccount",
		"ValidatingAdmissionPolicy",
		"ValidatingAdmissionPolicyBinding",
	]);
	for (const ns of [control, runs]) {
		expect(
			resource(docs, "Namespace", ns).metadata?.labels?.["pod-security.kubernetes.io/enforce"],
		).toBe("restricted");
		expect(resource<V1NetworkPolicy>(docs, "NetworkPolicy", "deny", ns).spec).toEqual({
			podSelector: {},
			policyTypes: ["Ingress", "Egress"],
		});
	}
	expect(docs.filter((d) => d.kind === "Service")).toHaveLength(2);
	for (const app of ["warren", "postgres"]) {
		expect(resource<V1Service>(docs, "Service", app, control).spec).toMatchObject({
			type: "ClusterIP",
			selector: { app },
		});
		expect(deployment(app)?.automountServiceAccountToken).toBe(app === "warren");
		expect(deployment(app)?.securityContext?.runAsNonRoot).toBe(true);
		expect(deployment(app)?.containers[0]?.securityContext).toEqual({
			allowPrivilegeEscalation: false,
			capabilities: { drop: ["ALL"] },
		});
	}
	expect(
		resource<V1ServiceAccount>(docs, "ServiceAccount", "default", runs)
			.automountServiceAccountToken,
	).toBe(false);
});

test("no outbound catch-all, public endpoint or database access from the worker", () => {
	const policies = docs.filter((d) => d.kind === "NetworkPolicy") as V1NetworkPolicy[];
	expect(policies).toHaveLength(5);
	const policy = (name: string, ns = control) =>
		resource<V1NetworkPolicy>(docs, "NetworkPolicy", name, ns).spec;
	const to = (namespace: string, labels: Record<string, string>) => ({
		namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": namespace } },
		podSelector: { matchLabels: labels },
	});
	const dns = {
		to: [to("kube-system", { "k8s-app": "kube-dns" })],
		ports: [
			{ protocol: "TCP", port: 53 },
			{ protocol: "UDP", port: 53 },
		],
	};
	const tcp = (port: number) => [{ port, protocol: "TCP" }];
	const warren = to(control, { app: "warren" });
	expect(policy("callbacks", runs)?.egress).toEqual([dns, { to: [warren], ports: tcp(8080) }]);
	expect(policy("warren")?.egress).toEqual([
		dns,
		{ to: [to(control, { app: "postgres" })], ports: tcp(5432) },
		{ to: [{ ipBlock: { cidr: "10.96.0.1/32" } }], ports: tcp(443) },
	]);
	expect<unknown>(policy("warren")?.ingress).toEqual([
		{ from: [to(runs, { "warren.io/managed-by": "warren" })], ports: tcp(8080) },
	]);
	expect<unknown>(policy("database")?.ingress).toEqual([{ from: [warren], ports: tcp(5432) }]);
	expect(policy("database")?.egress).toBeUndefined();
});

test("zero pods and zero secrets, explicit bounded transition and exact rollback", () => {
	const locked: KubernetesObject[] = render(["--lock"], example).items;
	expect(() => render(["--allow-one-synthetic"], example)).toThrow();
	const open = render(["--allow-one-synthetic", "--verified-retained-origin"], example).items;
	expect(locked).toEqual(docs.filter((d) => ["Role", "ResourceQuota"].includes(d.kind ?? "")));
	expect(open.map((d) => d.kind)).toEqual(["ResourceQuota", "Role"]);
	for (const [stage, count] of [
		[locked, "0"],
		[open, "1"],
	] as const) {
		expect(resource<V1ResourceQuota>(stage, "ResourceQuota", "runs", runs).spec?.hard).toEqual({
			pods: count,
			"count/pods": count,
			secrets: "0",
			persistentvolumeclaims: "1",
			services: "0",
			"limits.cpu": "1",
			"limits.memory": "1Gi",
			"limits.ephemeral-storage": "2Gi",
		});
		const rules = resource<V1Role>(stage, "Role", "runs", runs).rules ?? [];
		expect(rules.flatMap((r) => r.resources)).toEqual(["pods", "pods/log", "configmaps", "events"]);
		expect(rules[0]?.verbs).toEqual([
			"get",
			"list",
			"watch",
			"delete",
			...(count === "1" ? ["create"] : []),
		]);
	}
	const name = "warren-dev-synthetic";
	const spec = resource<V1ValidatingAdmissionPolicy>(docs, "ValidatingAdmissionPolicy", name).spec;
	expect(spec?.failurePolicy).toBe("Fail");
	expect(spec?.validations?.length).toBeGreaterThan(0);
	for (const rule of spec?.validations ?? []) expect(rule.expression).not.toMatch(/[\r\n]/);
	expect(spec?.matchConstraints?.resourceRules?.[0]?.operations).toEqual(["CREATE", "UPDATE"]);
	expect(
		resource<V1ValidatingAdmissionPolicyBinding>(docs, "ValidatingAdmissionPolicyBinding", name)
			.spec,
	).toEqual({
		policyName: name,
		validationActions: ["Deny"],
		matchResources: { namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": runs } } },
	});
});

test("required app secrets, no external credentials, separate persistent state", () => {
	expect(server?.image).toBe(input.warren);
	expect(db?.image).toBe(input.postgres);
	expect(docs.filter((d) => d.kind === "PersistentVolumeClaim")).toHaveLength(3);
	expect(
		resource<V1PersistentVolumeClaim>(docs, "PersistentVolumeClaim", "fixture", runs).spec,
	).toEqual({
		volumeName: "warren-dev-runs-fixture",
		accessModes: ["ReadWriteOnce"],
		storageClassName: "warren-encrypted-retain",
		resources: { requests: { storage: "10Gi" } },
	});
	expect(server?.volumeMounts).toEqual([{ name: "data", mountPath: "/data" }]);
	for (const app of ["warren", "postgres"]) {
		const name = `${app}-data`;
		expect(
			resource<V1PersistentVolumeClaim>(docs, "PersistentVolumeClaim", name, control).spec,
		).toMatchObject({
			storageClassName: "warren-encrypted-retain",
			accessModes: ["ReadWriteOnce"],
		});
		expect(deployment(app)?.volumes?.[0]?.persistentVolumeClaim?.claimName).toBe(name);
	}
	const refs = [...(server?.env ?? []), ...(db?.env ?? [])].flatMap((e) =>
		e.valueFrom
			? [[e.name, e.valueFrom.secretKeyRef?.name, e.valueFrom.secretKeyRef?.optional]]
			: [],
	);
	expect(refs).toEqual([
		["WARREN_API_TOKEN", "warren-access", false],
		["DB_PASSWORD", "warren-db", false],
		["POSTGRES_PASSWORD", "postgres-admin", false],
		["APP_PASSWORD", "warren-db", false],
	]);
	expect(
		resource<V1ConfigMap>(docs, "ConfigMap", "init-warren", control).data?.["init.sql"],
	).toContain("LOGIN NOSUPERUSER");
	const env = Object.fromEntries((server?.env ?? []).map((e) => [e.name, e.value]));
	expect(env).toMatchObject({
		WARREN_AUTH: "token",
		WARREN_RUNTIME: "k8s",
		WARREN_FORGE: "fake",
		WARREN_AUTO_OPEN_PR: "false",
		GIT_ALLOW_PROTOCOL: "file",
		WARREN_K8S_MAX_PENDING_PODS: "1",
		WARREN_K8S_MAX_QUEUE_DEPTH: "1",
		WARREN_K8S_MAX_PROJECT_CONCURRENCY: "1",
		WARREN_DB_URL:
			"postgres://warren:$(DB_PASSWORD)@postgres.warren-dev.svc.cluster.local:5432/warren",
	});
	expect(JSON.stringify([server, db])).not.toMatch(/OAUTH|ANTHROPIC|OPENAI|GITHUB_TOKEN/);
	expect(JSON.stringify(docs)).not.toContain("autoscaler");
});

test("reject missing, tagged, swapped, duplicate or extra inputs and unsafe API access", () => {
	for (const bad of [
		"",
		example.replace(/@sha256:1+/, ":latest"),
		example.replace("warren-synthetic", "warren-agent"),
		example.replace("3".repeat(64), "1".repeat(64)),
		example.replace("10.96.0.1", "192.0.2.2"),
		`${example}extra`,
	]) {
		expect(() => render([], bad)).toThrow();
	}
	const result = Bun.spawnSync(
		[process.execPath, "--no-env-file", "scripts/uks/dev/render.ts", "--open"],
		{ stdin: Buffer.from(example) },
	);
	expect(result.exitCode).toBe(1);
	expect(result.stdout.length).toBe(0);
});

test("both offline rehearsal commands reject unsupported options before reading stdin", () => {
	for (const cmd of [
		[process.execPath, "--no-env-file", "scripts/uks/dev/rehearse.ts"],
		["python3", "deploy/upcloud/dev/check-policy.py"],
	]) {
		const result = Bun.spawnSync([...cmd, "--open"], { stdin: Buffer.from(example) });
		expect(result.exitCode).toBe(1);
		expect(result.stdout.length).toBe(0);
		expect(result.stderr.toString()).toContain("accepts no arguments");
	}
});

test("shell helpers explain invalid options and refuse a main or malformed receipt branch", () => {
	const temp = mkdtempSync(join(tmpdir(), "uks-input-"));
	try {
		const bare = join(temp, "fixture.git");
		const extra = Bun.spawnSync(["sh", `${dir}/fixture.sh`, bare, "--open"]);
		expect(extra.exitCode).toBe(2);
		expect(extra.stderr.toString()).toContain("one absolute path");
		expect(existsSync(bare)).toBeFalse();
		writeFileSync(join(temp, "git"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
		const failed = Bun.spawnSync(["sh", `${dir}/fixture.sh`, bare], {
			env: { PATH: `${temp}:${process.env.PATH}` },
		});
		expect(failed.exitCode).toBe(1);
		expect(existsSync(bare)).toBeFalse();
		for (const name of ["main", "wrong..ref", "-bad"]) {
			const result = Bun.spawnSync([
				"bash",
				`${dir}/verify-receipt.sh`,
				temp,
				"run_test",
				name,
				"0".repeat(40),
			]);
			expect(result.exitCode).toBe(2);
			expect(result.stderr.toString()).toContain("run branch");
			expect(result.stdout.length).toBe(0);
		}
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
});

test("production provider constructs a restricted pod with optional absent secrets and scoped callbacks", async () => {
	const { pod } = await rehearsal(example);
	const agent = pod.spec?.containers[0];
	expect(pod.spec?.automountServiceAccountToken).toBe(false);
	expect(pod.spec?.serviceAccountName).toBeUndefined();
	expect(agent?.image).toBe(input.synthetic);
	expect(agent?.securityContext?.runAsUser).toBe(1000);
	expect(agent?.securityContext?.capabilities?.add).toBeUndefined();
	expect(agent?.env?.find((e) => e.name === "WARREN_AGENT_RUNTIME")?.value).toBe(
		DEFAULT_RUNTIME_ID,
	);
	expect(agent?.command).toEqual(["bun", "run", "agent:run"]);
	expect(agent?.resources?.limits).toEqual({
		cpu: "1000m",
		memory: "1024Mi",
		"ephemeral-storage": "2048Mi",
	});
	expect(agent?.securityContext?.allowPrivilegeEscalation).toBe(false);
	expect(pod.spec?.initContainers?.[0]).toMatchObject({
		image: input.init,
		command: ["bun", "run", "workspace:init"],
	});
	expect(agent?.env?.find((e) => e.name === "WARREN_API_URL")?.value).toBe(callback);
	expect(agent?.env?.find((e) => e.name === "WARREN_API_TOKEN")?.value).toStartWith(
		"wrs1.run_offline.",
	);
	for (const e of agent?.env ?? [])
		if (e.valueFrom) expect(e.valueFrom.secretKeyRef?.optional).toBe(true);
});

test("export tracked image inputs with a read-only control seed", () => {
	const temp = mkdtempSync(join(tmpdir(), "uks-dev-"));
	try {
		const config = join(temp, "gitconfig");
		const env = {
			PATH: process.env.PATH,
			HOME: temp,
			GIT_CONFIG_SYSTEM: config,
			GIT_CONFIG_GLOBAL: "/dev/null",
			GIT_ALLOW_PROTOCOL: "file",
		};
		const run = (cmd: string[], cwd = temp, extra: Record<string, string> = {}) => {
			const result = Bun.spawnSync(cmd, { cwd, env: { ...env, ...extra } });
			if (result.exitCode !== 0) throw new Error(result.stderr.toString());
			return result.stdout.toString().trim();
		};
		const repo = join(temp, "source");
		mkdirSync(repo);
		for (const file of [
			"Dockerfile",
			".dockerignore",
			"bun.lock",
			"bunfig.toml",
			"package.json",
			"tsconfig.json",
			"src/cli/main.ts",
			"deploy/docker/Dockerfile.workspace-init",
			`${dir}/prepare.sh`,
			`${dir}/fixture.sh`,
		]) {
			mkdirSync(dirname(join(repo, file)), { recursive: true });
			copyFileSync(file, join(repo, file));
		}
		run(["git", "init", "-q"], repo);
		run(["git", "add", "."], repo);
		run(
			[
				"git",
				"-c",
				"user.name=Fixture",
				"-c",
				"user.email=test@example.invalid",
				"commit",
				"-qm",
				"test",
			],
			repo,
		);
		writeFileSync(join(repo, "src/private"), "untracked");
		const output = join(temp, "export");
		const prepare = ["bash", `${dir}/prepare.sh`, output];
		run(prepare, repo);
		expect(() => run(prepare, repo)).toThrow();
		expect(existsSync(join(output, "src/private"))).toBe(false);
		expect(statSync(output).mode & 0o777).toBe(0o700);
		expect(statSync(join(output, "src")).mode & 0o005).toBe(0o005);
		expect(statSync(join(output, "src/cli/main.ts")).mode & 0o005).toBe(0o005);
		expect(statSync(join(output, "package.json")).mode & 0o004).toBe(0o004);
		for (const file of ["Dockerfile", "deploy/docker/Dockerfile.workspace-init"])
			expect(readFileSync(join(output, file), "utf8")).toEndWith("USER 1000:1000\n");
		expect(readFileSync(join(output, "Dockerfile"), "utf8")).toContain(
			"url.file:///fixtures/warren.git.insteadOf fake://synthetic/fixture",
		);
		const docker = readFileSync(join(output, "Dockerfile"), "utf8");
		expect(docker).toContain("chmod -R a+rX,a-w /fixtures");
		expect(docker).toContain("rm -r /fixtures/warren.git/synthetic-worker");
		expect(readFileSync(join(output, dir, "fixture.sh"))).toEqual(
			readFileSync(join(repo, dir, "fixture.sh")),
		);
		run(["git", "rm", "-q", "bun.lock"], repo);
		run(
			[
				"git",
				"-c",
				"user.name=Fixture",
				"-c",
				"user.email=test@example.invalid",
				"commit",
				"-qm",
				"missing input",
			],
			repo,
		);
		const failed = join(temp, "incomplete");
		expect(() => run(["bash", `${dir}/prepare.sh`, failed], repo)).toThrow();
		expect(existsSync(failed)).toBeFalse();
	} finally {
		rmSync(temp, { recursive: true, force: true });
	}
});
