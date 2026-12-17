import { beforeAll, describe, expect, test } from "bun:test";
import type {
	KubernetesObject,
	V1Deployment,
	V1Pod,
	V1ResourceQuota,
	V1Role,
	V1RoleBinding,
	V1Service,
	V1StatefulSet,
} from "@kubernetes/client-node";
import { Snapshot } from "./admission.ts";
import { inspectApplication, resource } from "./application.ts";
import { inspectAutoscaler } from "./autoscaler.ts";
import { check, only } from "./check.ts";
import { checkRunPod, named } from "./containers.ts";
import { fixture, renderExample } from "./render.ts";

describe.skipIf(!Bun.which("kubectl"))("UKS application and worker profile", () => {
	let application: KubernetesObject[], addons: KubernetesObject[], pod: V1Pod;
	beforeAll(async () => {
		({ application, addons } = renderExample(fixture));
		const snapshot = new Snapshot(inspectApplication(application));
		await snapshot.attempt("run_profile");
		pod = only(snapshot.pods, "expected pod");
	});

	test("the two rendered stacks and provider pod agree", () => {
		expect(inspectAutoscaler(addons)).toEqual({ min: 2, max: 10 });
		expect(inspectApplication(application).WARREN_RUNTIME).toBe("k8s");
		checkRunPod(pod);
	});

	test("unexpected objects, public routes and unresolved placeholders fail", () => {
		for (const kind of ["Ingress", "Secret", "Job", "Pod", "Deployment"]) {
			expect(() => inspectApplication([...application, { kind }])).toThrow();
		}
		expect(() =>
			inspectApplication([...application, { kind: "Role", metadata: { name: "CHANGE_ME" } }]),
		).toThrow();
	});

	test("callback resolves exclusively to Warren TCP 8080", () => {
		for (const patch of [
			{ type: "LoadBalancer" },
			{ type: "NodePort" },
			{ externalIPs: ["192.0.2.2"] },
			{ selector: {} },
			{ selector: { app: "wrong" } },
			{ ports: [{ port: 8888 }] },
			{ ports: [{ port: 8080, targetPort: "missing" }] },
			{ ports: [{ port: 8080, targetPort: 9999 }] },
			{ ports: [{ port: 8080, protocol: "UDP" }] },
		]) {
			const docs = structuredClone(application);
			const svc = resource<V1Service>(docs, "Service", "warren", "warren");
			svc.spec = Object.assign({}, svc.spec, patch);
			expect(() => inspectApplication(docs)).toThrow();
		}
		const docs = structuredClone(application);
		const pg = resource<V1StatefulSet>(docs, "StatefulSet", "postgres", "warren");
		const svc = resource<V1Service>(docs, "Service", "warren", "warren");
		check(pg.spec, "postgres");
		pg.spec.template.metadata = { labels: svc.spec?.selector };
		expect(() => inspectApplication(docs)).toThrow("selector");
	});

	test("a Unix socket preempts TCP even when host, port and Service match", () => {
		for (const source of [
			{ value: "/tmp/warren.sock" },
			{ valueFrom: { configMapKeyRef: { name: "settings", key: "socket" } } },
		]) {
			const docs = structuredClone(application);
			const template = resource<V1Deployment>(docs, "Deployment", "warren", "warren").spec
				?.template;
			named(template?.spec?.containers, "warren").env?.push({
				name: "WARREN_BIND_SOCKET",
				...source,
			});
			expect(() => inspectApplication(docs)).toThrow(/TCP listener|indirect/);
		}
	});

	test("the 50-pod backstop must cover the whole run namespace", () => {
		for (const restriction of [
			{ scopes: ["Terminating"] },
			{ scopeSelector: { matchExpressions: [{ scopeName: "Terminating", operator: "Exists" }] } },
		]) {
			const docs = structuredClone(application);
			const quota = resource<V1ResourceQuota>(
				docs,
				"ResourceQuota",
				"warren-runs-quota",
				"warren-runs",
			);
			check(quota.spec, "quota");
			Object.assign(quota.spec, restriction);
			expect(() => inspectApplication(docs)).toThrow("run pod quota");
		}
	});

	test("require the exact Postgres credential key", () => {
		const docs = structuredClone(application);
		const pg = resource<V1StatefulSet>(docs, "StatefulSet", "postgres", "warren");
		const ref = named(
			named(pg.spec?.template.spec?.containers, "postgres").env,
			"POSTGRES_PASSWORD",
		).valueFrom?.secretKeyRef;
		check(ref, "credential");
		ref.key = "wrong";
		expect(() => inspectApplication(docs)).toThrow("Secret");
	});

	test("the deployment must select the private pull account without overriding it", () => {
		for (const patch of [
			{ imagePullSecrets: [{ name: "override" }] },
			{ serviceAccountName: "default" },
		]) {
			const docs = structuredClone(application);
			const template = resource<V1Deployment>(docs, "Deployment", "warren", "warren").spec
				?.template;
			check(template?.spec, "template");
			Object.assign(template.spec, patch);
			expect(() => inspectApplication(docs)).toThrow("pull credentials");
		}
	});

	test("unresolved account configuration cannot fall back to the default", () => {
		for (const source of ["configMapKeyRef", "secretKeyRef", "envFrom"]) {
			const docs = structuredClone(application);
			const template = resource<V1Deployment>(docs, "Deployment", "warren", "warren").spec
				?.template;
			const control = named(template?.spec?.containers, "warren");
			if (source === "envFrom") control.envFrom = [{ configMapRef: { name: "settings" } }];
			else
				control.env?.push({
					name: "WARREN_K8S_SERVICE_ACCOUNT",
					valueFrom: { [source]: { name: "settings", key: "account" } },
				});
			expect(() => inspectApplication(docs)).toThrow("indirect");
		}
	});

	test("both sides of the agent commit identity must reach the pod", () => {
		for (const key of [
			"GIT_AUTHOR_NAME",
			"GIT_AUTHOR_EMAIL",
			"GIT_COMMITTER_NAME",
			"GIT_COMMITTER_EMAIL",
		]) {
			const run = structuredClone(pod);
			named(named(run.spec?.containers, "agent").env, key).value = "wrong";
			expect(() => checkRunPod(run)).toThrow("Git identity");
		}
	});

	test("the server needs its API token, CA and pod permissions to dispatch", () => {
		for (const patch of [
			{ automountServiceAccountToken: false },
			{ automountServiceAccountToken: undefined },
		]) {
			const docs = structuredClone(application);
			const template = resource<V1Deployment>(docs, "Deployment", "warren", "warren").spec
				?.template;
			check(template?.spec, "template");
			Object.assign(template.spec, patch);
			expect(() => inspectApplication(docs)).toThrow("control plane token");
		}
		for (const field of ["Role", "RoleBinding"]) {
			expect(() => inspectApplication(application.filter((d) => d.kind !== field))).toThrow();
		}
		const docs = structuredClone(application);
		const template = resource<V1Deployment>(docs, "Deployment", "warren", "warren").spec?.template;
		named(named(template?.spec?.containers, "warren").env, "NODE_EXTRA_CA_CERTS").value = "/wrong";
		expect(() => inspectApplication(docs)).toThrow("cluster CA");
	});

	test("combine split pod permissions only across applicable Role rules", () => {
		const docs = structuredClone(application);
		const role = resource<V1Role>(docs, "Role", "warren-run-pods", "warren-runs");
		const reads = { apiGroups: [""], resources: ["pods"], verbs: ["get", "list", "watch"] };
		const writes = { ...reads, verbs: ["create", "delete"] };
		role.rules = [
			...(role.rules ?? []).filter((r) => !r.resources?.includes("pods")),
			reads,
			writes,
		];
		expect(inspectApplication(docs).WARREN_RUNTIME).toBe("k8s");
		for (const patch of [
			{ apiGroups: ["other"] },
			{ resources: ["jobs"] },
			{ resourceNames: ["one"] },
		]) {
			const copy = structuredClone(docs);
			const rules = resource<V1Role>(copy, "Role", "warren-run-pods", "warren-runs").rules;
			const write = rules?.find((r) => r.resources?.includes("pods") && r.verbs.includes("create"));
			check(write, "split grant");
			Object.assign(write, patch);
			expect(() => inspectApplication(copy)).toThrow("run permissions");
		}
	});

	test("require the cross-namespace grant for the control plane", () => {
		const docs = structuredClone(application);
		const role = resource<V1Role>(docs, "Role", "warren-run-pods", "warren-runs");
		for (const rule of role.rules ?? [])
			if (rule.resources?.includes("pods")) rule.verbs = rule.verbs.filter((v) => v !== "create");
		expect(() => inspectApplication(docs)).toThrow("run permissions");
		const changed = structuredClone(application);
		const binding = resource<V1RoleBinding>(
			changed,
			"RoleBinding",
			"warren-run-pods",
			"warren-runs",
		);
		only(binding.subjects ?? [], "subject").namespace = "warren-runs";
		expect(() => inspectApplication(changed)).toThrow("run account binding");
	});

	test("pod defaults cannot bypass pull credentials even with automount disabled", () => {
		for (const patch of [
			{ imagePullSecrets: [{ name: "override" }] },
			{ serviceAccountName: "someone-else" },
			{ serviceAccount: "alias" },
		]) {
			const spec = pod.spec;
			check(spec, "pod");
			expect(() => checkRunPod({ ...pod, spec: { ...spec, ...patch } })).toThrow("default pull");
		}
	});

	test("check the generated callback, pull policy and image version", () => {
		for (const field of ["url", "image", "policy"]) {
			const run = structuredClone(pod);
			const agent = named(run.spec?.containers, "agent");
			if (field === "url") named(agent.env, "WARREN_API_URL").value = "http://wrong.invalid";
			if (field === "image") agent.image = "registry.invalid/rehearsal/warren-agent:latest";
			if (field === "policy") agent.imagePullPolicy = "Never";
			expect(() => checkRunPod(run)).toThrow();
		}
	});

	test("deployment constants, caps, storage, quota and keys cannot drift together", () => {
		const source = JSON.stringify(application);
		for (const key of [
			"offline-v1",
			"WARREN_K8S_MAX_PROJECT_CONCURRENCY",
			"WARREN_K8S_MAX_QUEUE_DEPTH",
			"WARREN_K8S_MAX_PENDING_PODS",
			"WARREN_K8S_CALLBACK_PORT",
			"warren-api-token",
			"5Gi",
			"10Gi",
			'"pods":"50"',
			"ghcr-pull",
		]) {
			expect(source).toContain(key);
			expect(() =>
				inspectApplication(
					JSON.parse(source.replaceAll(key, key.startsWith('"') ? '"pods":"51"' : "wrong")),
				),
			).toThrow();
		}
	});

	test("the pilot rejects missing, conflicting and incorrect scaling flags", () => {
		const docs = structuredClone(addons);
		const dep = resource<V1Deployment>(docs, "Deployment", "cluster-autoscaler", "kube-system");
		const c = named(dep.spec?.template.spec?.containers, "cluster-autoscaler");
		const group = "--nodes=2:3:workers";
		const cap = "--max-nodes-total=3";
		c.args = [group, cap];
		expect(inspectAutoscaler(docs, 3)).toEqual({ min: 2, max: 3 });
		for (const args of [
			[group],
			[cap],
			[group, "--max-nodes-total=10"],
			["--nodes=1:3:workers", cap],
			[group, cap, group],
		]) {
			c.args = args;
			expect(() => inspectAutoscaler(docs, 3)).toThrow();
		}
		c.args = [group, cap];
		c.command?.push("--max-nodes-total=10");
		expect(() => inspectAutoscaler(docs, 3)).toThrow("duplicate");
	});

	test("check the rendered cluster, scaling bounds, single group and credentials", () => {
		const source = JSON.stringify(addons);
		for (const key of [
			fixture.cluster_id,
			"--nodes=2:10:workers",
			"--max-nodes-total=10",
			"upcloud-autoscaler",
			"UPCLOUD_TOKEN",
		]) {
			expect(source).toContain(key);
			expect(() => inspectAutoscaler(JSON.parse(source.replaceAll(key, "wrong")))).toThrow();
		}
		const docs = structuredClone(addons);
		const dep = resource<V1Deployment>(docs, "Deployment", "cluster-autoscaler", "kube-system");
		named(dep.spec?.template.spec?.containers, "cluster-autoscaler").args?.push(
			"--nodes=1:2:other",
		);
		expect(() => inspectAutoscaler(docs)).toThrow("duplicate");
	});
});
