import type { V1PodSpec, V1Role, V1RoleBinding, V1ServiceAccount } from "@kubernetes/client-node";
import { resolveAdmissionCaps } from "../../src/runtime/k8s/admission.ts";
import { loadServerConfigFromEnv } from "../../src/server/config.ts";
import { check } from "./check.ts";
import { credential, literals, named } from "./containers.ts";

const tokenDir = "/var/run/secrets/kubernetes.io/serviceaccount";
const caFile = `${tokenDir}/ca.crt`;

// The fake API cannot authenticate. Verify the corresponding declarations
// on the real control plane, without trying to read a token or contact it.
function checkRunAccess(role: V1Role, binding: V1RoleBinding) {
	const ref = binding.roleRef;
	check(
		ref.apiGroup === "rbac.authorization.k8s.io" &&
			ref.kind === "Role" &&
			ref.name === "warren-run-pods" &&
			binding.subjects?.some(
				(s) => s.kind === "ServiceAccount" && s.name === "warren" && s.namespace === "warren",
			),
		"run account binding",
	);
	for (const [resource, verbs] of Object.entries({
		pods: ["list", "create", "watch", "get", "delete"],
		"pods/log": ["get", "watch"],
		configmaps: ["get", "list", "create", "delete"],
		events: ["list", "watch"],
	})) {
		// Check the union of explicit grants in this namespace-scoped profile.
		const granted = new Set(
			(role.rules ?? [])
				.filter(
					(rule) =>
						rule.apiGroups?.includes("") &&
						rule.resources?.includes(resource) &&
						!rule.resourceNames?.length,
				)
				.flatMap((rule) => rule.verbs),
		);
		check(
			verbs.every((verb) => granted.has(verb)),
			"run permissions",
		);
	}
}

export function controlEnvironment(
	spec: V1PodSpec,
	sa: V1ServiceAccount,
	role: V1Role,
	binding: V1RoleBinding,
	profile: "normal" | "burst",
) {
	check(
		spec.serviceAccountName === "warren" &&
			!spec.serviceAccount &&
			!spec.imagePullSecrets?.length &&
			sa.imagePullSecrets?.some((s) => s.name === "ghcr-pull"),
		"Warren pull credentials",
	);
	const c = named(spec.containers, "warren");
	check(
		spec.automountServiceAccountToken === true &&
			!c.volumeMounts?.some(
				(v) => v.mountPath === tokenDir || v.mountPath.startsWith(`${tokenDir}/`),
			),
		"control plane token",
	);
	check(
		!c.env?.some((e) =>
			["KUBECONFIG", "KUBERNETES_SERVICE_HOST", "KUBERNETES_SERVICE_PORT"].includes(e.name),
		),
		"cluster connection override",
	);
	checkRunAccess(role, binding);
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
	check(env.NODE_EXTRA_CA_CERTS === caFile, "cluster CA");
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
	const burst = profile === "burst";
	const project = burst ? 20 : 3;
	const pending = burst ? 25 : 20;
	if (burst)
		check(
			env.WARREN_K8S_MEMORY_REQUEST_MIB === "4096" && env.WARREN_K8S_MEMORY_LIMIT_MIB === "4096",
			"burst memory settings",
		);
	check(
		env.WARREN_K8S_MAX_QUEUE_DEPTH === "50" &&
			env.WARREN_K8S_MAX_PENDING_PODS === String(pending) &&
			env.WARREN_K8S_MAX_PROJECT_CONCURRENCY === String(project),
		"explicit UKS caps",
	);
	check(
		caps.maxProjectConcurrency === project &&
			caps.maxPendingPods === pending &&
			caps.maxQueueDepth === 50,
		"Warren admission limits",
	);
	return env;
}
