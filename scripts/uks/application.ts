import type {
	KubernetesObject,
	V1Deployment,
	V1PersistentVolumeClaim,
	V1PodTemplateSpec,
	V1ResourceQuota,
	V1Service,
	V1ServiceAccount,
	V1StatefulSet,
} from "@kubernetes/client-node";
import { resolveAdmissionCaps } from "../../src/runtime/k8s/admission.ts";
import { loadServerConfigFromEnv } from "../../src/server/config.ts";
import { check, only } from "./check.ts";
import { credential, literals, named } from "./containers.ts";

export function resource<T extends KubernetesObject>(
	docs: KubernetesObject[],
	kind: string,
	name: string,
	namespace?: string,
): T {
	return only(
		docs.filter(
			(d) => d.kind === kind && d.metadata?.name === name && d.metadata.namespace === namespace,
		),
		"missing or duplicate UKS resource",
	) as T;
}

function checkSurface(docs: KubernetesObject[]) {
	const allowed = [
		"Namespace",
		"ResourceQuota",
		"ServiceAccount",
		"Role",
		"RoleBinding",
		"Service",
		"LimitRange",
		"PersistentVolumeClaim",
		"Deployment",
		"StatefulSet",
		"NetworkPolicy",
	];
	check(
		docs.every((d) => allowed.includes(d.kind ?? "")),
		"unexpected application object",
	);
	check(
		!/REPLACE_ME|CHANGE_ME|REPLACE_IMAGE_TAG|ghcr\.io\/OWNER\/|\$\{UPCLOUD_CLUSTER_ID\}/.test(
			JSON.stringify(docs),
		),
		"UKS placeholder",
	);
	check(
		docs.filter((d) => d.kind === "Deployment" || d.kind === "StatefulSet").length === 2,
		"unexpected workload",
	);
	for (const d of docs.filter((item) => item.kind === "Service")) {
		const spec = (d as V1Service).spec;
		check(
			spec && (spec.type ?? "ClusterIP") === "ClusterIP" && !spec.externalIPs?.length,
			"external Service",
		);
	}
}

function callback(service: V1Service, control: V1PodTemplateSpec, db: V1PodTemplateSpec) {
	const keys = Object.entries(service.spec?.selector ?? {});
	const matches = (pod: V1PodTemplateSpec) =>
		keys.every(([key, value]) => pod.metadata?.labels?.[key] === value);
	check(keys.length && matches(control) && !matches(db), "callback selector");
	const port = only(service.spec?.ports ?? [], "callback Service port");
	check(port.port === 8080 && (port.protocol ?? "TCP") === "TCP", "callback must use TCP 8080");
	const warren = named(control.spec?.containers, "warren");
	const target = port.targetPort ?? port.port;
	const endpoint = only(
		warren.ports?.filter((p) =>
			typeof target === "number" ? p.containerPort === target : p.name === target,
		) ?? [],
		"callback target",
	);
	check(
		endpoint.containerPort === 8080 && (endpoint.protocol ?? "TCP") === "TCP",
		"callback backend",
	);
	if (typeof target === "string") {
		check(
			!control.spec?.containers.some(
				(c) => c !== warren && c.ports?.some((p) => p.name === target),
			),
			"ambiguous named port",
		);
	}
}

function storage(docs: KubernetesObject[], db: V1StatefulSet) {
	const pvc = resource<V1PersistentVolumeClaim>(
		docs,
		"PersistentVolumeClaim",
		"warren-data",
		"warren",
	);
	check(pvc.spec?.resources?.requests?.storage === "5Gi", "Warren storage");
	const data = only(db.spec?.volumeClaimTemplates ?? [], "Postgres claim");
	check(
		data.metadata?.name === "data" && data.spec?.resources?.requests?.storage === "10Gi",
		"Postgres storage",
	);
	const pg = named(db.spec?.template.spec?.containers, "postgres");
	credential(pg, "POSTGRES_USER", "postgres-credentials", "postgres-user");
	credential(pg, "POSTGRES_PASSWORD", "postgres-credentials", "postgres-password");
	credential(pg, "POSTGRES_DB", "postgres-credentials", "postgres-db");
}

function controlEnvironment(template: V1PodTemplateSpec) {
	const c = named(template.spec?.containers, "warren");
	check(c.image === "registry.invalid/rehearsal/warren:offline-v1", "Warren image");
	credential(c, "WARREN_API_TOKEN", "warren-secrets", "warren-api-token");
	credential(c, "WARREN_DB_URL", "warren-secrets", "warren-db-url");
	credential(c, "GITHUB_TOKEN", "warren-secrets", "github-token");
	credential(c, "CLAUDE_CODE_OAUTH_TOKEN", "warren-secrets", "claude-code-oauth-token");
	check(!c.env?.some((e) => e.name === "ANTHROPIC_API_KEY"), "unexpected API key");
	// The simulation cannot resolve indirect runtime settings. Dropping one
	// could silently change the run account, pod requests or admission caps.
	check(
		!c.envFrom?.length &&
			!c.env?.some((e) => /^(WARREN_K8S_|WARREN_BIND_)/.test(e.name) && e.value === undefined),
		"indirect Kubernetes runtime configuration",
	);
	check(
		c.command?.length === 2 &&
			c.command[0] === "warren" &&
			c.command[1] === "serve" &&
			!c.args?.length,
		"Warren server command",
	);
	const env = literals(c);
	const { transport } = loadServerConfigFromEnv({
		env: { ...env, WARREN_API_TOKEN: "synthetic-callback" },
		defaultUiDistDir: "/offline",
	});
	check(
		transport.kind === "tcp" && transport.hostname === "0.0.0.0" && transport.port === 8080,
		"Warren TCP listener",
	);
	check(env.WARREN_RUNTIME === "k8s" && env.WARREN_K8S_NAMESPACE === "warren-runs", "runtime");
	check(
		env.WARREN_GIT_AUTHOR_NAME === "warren-rehearsal" &&
			env.WARREN_GIT_AUTHOR_EMAIL === "rehearsal@example.invalid",
		"synthetic author",
	);
	check(
		env.WARREN_K8S_CALLBACK_SERVICE === "warren" &&
			env.WARREN_K8S_CALLBACK_NAMESPACE === "warren" &&
			env.WARREN_K8S_CALLBACK_PORT === "8080" &&
			env.WARREN_BIND_PORT === "8080" &&
			env.WARREN_BIND_HOST === "0.0.0.0",
		"callback configuration",
	);
	const caps = resolveAdmissionCaps(env);
	check(
		env.WARREN_K8S_MAX_QUEUE_DEPTH === "50" &&
			env.WARREN_K8S_MAX_PENDING_PODS === "20" &&
			env.WARREN_K8S_MAX_PROJECT_CONCURRENCY === "3",
		"explicit UKS caps",
	);
	check(
		caps.maxProjectConcurrency === 3 && caps.maxPendingPods === 20 && caps.maxQueueDepth === 50,
		"Warren admission limits",
	);
	return env;
}

export function inspectApplication(docs: KubernetesObject[]) {
	checkSurface(docs);
	resource(docs, "Namespace", "warren");
	resource(docs, "Namespace", "warren-runs");
	const quota = resource<V1ResourceQuota>(
		docs,
		"ResourceQuota",
		"warren-runs-quota",
		"warren-runs",
	);
	check(quota.spec?.hard?.pods === "50", "run pod quota");
	const db = resource<V1StatefulSet>(docs, "StatefulSet", "postgres", "warren");
	storage(docs, db);
	const control = resource<V1Deployment>(docs, "Deployment", "warren", "warren").spec?.template;
	check(control?.spec && db.spec, "application templates");
	const sa = resource<V1ServiceAccount>(docs, "ServiceAccount", "warren", "warren");
	check(
		control.spec.serviceAccountName === "warren" &&
			!control.spec.imagePullSecrets?.length &&
			sa.imagePullSecrets?.some((s) => s.name === "ghcr-pull"),
		"Warren pull credentials",
	);
	callback(resource<V1Service>(docs, "Service", "warren", "warren"), control, db.spec.template);
	return controlEnvironment(control);
}
