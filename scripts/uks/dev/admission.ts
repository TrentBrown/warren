import { KNOWN_PROVIDER_NAMES, primaryProviderEnvKey } from "../../../src/core/providers.ts";
import { DEFAULT_RUNTIME_ID } from "../../../src/registry/schema.ts";
import { SUBSCRIPTION_TOKEN_ENV_KEY } from "../../../src/runtime/k8s/pod-env.ts";
import { origin } from "./origin.ts";
import { callback, control, runs, type Settings } from "./settings.ts";

export function gate(open: boolean) {
	const metadata = { name: "runs", namespace: runs };
	const count = open ? "1" : "0";
	const quota = {
		apiVersion: "v1",
		kind: "ResourceQuota",
		metadata,
		spec: {
			hard: {
				pods: count,
				"count/pods": count,
				secrets: "0",
				persistentvolumeclaims: "1",
				services: "0",
				"limits.cpu": "1",
				"limits.memory": "1Gi",
				"limits.ephemeral-storage": "2Gi",
			},
		},
	};
	const rule = (resource: string, ...verbs: string[]) => ({
		apiGroups: [""],
		resources: [resource],
		verbs,
	});
	const role = {
		apiVersion: "rbac.authorization.k8s.io/v1",
		kind: "Role",
		metadata,
		rules: [
			rule("pods", "get", "list", "watch", "delete", ...(open ? ["create"] : [])),
			rule("pods/log", "get"),
			rule("configmaps", "get", "list", "create", "delete"),
			rule("events", "list", "watch"),
		],
	};
	// On open, grant creation last. On close, revoke it first.
	return open ? [quota, role] : [role, quota];
}

const commonEnv = ["WARREN_RUN_ID", "WARREN_BRANCH", "WARREN_BASE_BRANCH", "WARREN_WORKSPACE_PATH"];
const initEnv = [...commonEnv, "WARREN_SEED_MANIFEST", "WARREN_REPO_URL"];
const agentEnv = [
	...commonEnv,
	"WARREN_AGENT_RUNTIME",
	"WARREN_AGENT_METADATA",
	"WARREN_API_TOKEN",
	"WARREN_API_URL",
	"WARREN_PROMPT",
	"BUN_INSTALL_CACHE_DIR",
	"GIT_AUTHOR_NAME",
	"GIT_AUTHOR_EMAIL",
	"GIT_COMMITTER_NAME",
	"GIT_COMMITTER_EMAIL",
];

// Only the agent receives the builder's optional references. The run
// namespace cannot contain the Secrets, even during the open stage.
const absentKeys = [
	...KNOWN_PROVIDER_NAMES.map(primaryProviderEnvKey).filter(Boolean),
	SUBSCRIPTION_TOKEN_ENV_KEY,
];

// A matching entry alongside a later override must not pass.
function requiredEnv(container: string, name: string, condition: string) {
	const env = `variables.${container}.env`;
	return `${env}.exists_one(e, e.name == "${name}") && ${env}.all(e, e.name != "${name}" || (${condition}))`;
}

function container(alias: "init" | "agent", name: string, image: string, script: string) {
	const c = `variables.${alias}`;
	const literals = alias === "init" ? initEnv : agentEnv;
	const refs =
		alias === "init"
			? "false"
			: `e.name in ${JSON.stringify(absentKeys)} && has(e.valueFrom) && has(e.valueFrom.secretKeyRef) && e.valueFrom.secretKeyRef.optional == true`;
	return [
		`${c}.name == "${name}" && ${c}.image == "${image}" && ${c}.imagePullPolicy == "Always"`,
		`${c}.command == ["bun", "run", "${script}"] && !has(${c}.args) && !has(${c}.workingDir) && !has(${c}.lifecycle)`,
		`!has(${c}.startupProbe) && !has(${c}.livenessProbe) && !has(${c}.readinessProbe) && !has(${c}.restartPolicy)`,
		`!has(${c}.envFrom) && ${c}.env.all(e,
      (${refs}) ||
      (!has(e.valueFrom) && (e.name in ${JSON.stringify(literals)} || (e.name == "WARREN_GIT_TOKEN" && e.value == "fake-credential"))))`,
		`${c}.volumeMounts.all(m, !has(m.subPath) && !has(m.subPathExpr) &&
      ((m.name == "workspace" && m.mountPath == "/workspace" && (!has(m.readOnly) || !m.readOnly)) ||
      (m.name == "fixture" && m.mountPath == "/fixtures" && ${alias === "init" ? "m.readOnly" : "(!has(m.readOnly) || !m.readOnly)"}) ||
       (m.name == "seeds" && m.mountPath == "/seeds" && m.readOnly == true)))`,
		`${c}.volumeMounts.exists_one(m, m.name == "workspace") && ${c}.volumeMounts.exists_one(m, m.name == "fixture")`,
		`${c}.securityContext.runAsUser == 1000 && ${c}.securityContext.runAsGroup == 1000 && !${c}.securityContext.allowPrivilegeEscalation && !has(${c}.securityContext.capabilities.add)`,
		`["cpu","memory","ephemeral-storage"].all(k, k in ${c}.resources.limits && k in ${c}.resources.requests)`,
	];
}

// ResourceQuota denies even accidental creation of the optional Secrets the
// standard builder references. Only the synthetic fixture needs a Git origin.
export function admission(profile: Settings) {
	const apiVersion = "admissionregistration.k8s.io/v1";
	const name = "warren-dev-synthetic";
	const metadata = { name };
	const expressions = [
		`request.operation == "CREATE" && request.userInfo.username == "system:serviceaccount:${control}:warren"`,
		`object.metadata.labels["warren.io/managed-by"] == "warren" && object.spec.restartPolicy == "Never"`,
		`object.spec.automountServiceAccountToken == false && object.spec.serviceAccountName == "default" && !has(object.spec.imagePullSecrets)`,
		`!has(object.spec.runtimeClassName) && !has(object.spec.hostAliases) && !has(object.spec.dnsConfig) && object.spec.dnsPolicy == "ClusterFirst"`,
		`size(object.spec.containers) == 1 && size(object.spec.initContainers) == 1 && !has(object.spec.ephemeralContainers)`,
		`object.spec.volumes.all(v, (v.name == "workspace" && has(v.emptyDir) && has(v.emptyDir.sizeLimit)) ||
      (v.name == "fixture" && has(v.persistentVolumeClaim) && v.persistentVolumeClaim.claimName == "fixture" && (!has(v.persistentVolumeClaim.readOnly) || !v.persistentVolumeClaim.readOnly)) ||
      (v.name == "seeds" && has(v.configMap) && v.configMap.name == object.metadata.name + "-seeds"))`,
		...container("init", "workspace-init", profile.init, "workspace:init"),
		...container("agent", "agent", profile.synthetic, "agent:run"),
		`size(variables.agent.volumeMounts) == 2 && object.spec.volumes.exists_one(v,v.name == "fixture")`,
		`variables.init.env.filter(e, e.name == "WARREN_SEED_MANIFEST").size() == variables.init.volumeMounts.filter(m, m.name == "seeds").size()`,
		`variables.init.env.all(e, e.name != "WARREN_SEED_MANIFEST" || e.value == "/seeds/seeds.json")`,
		requiredEnv("init", "WARREN_REPO_URL", `e.value == "${origin}"`),
		requiredEnv("agent", "WARREN_AGENT_RUNTIME", `e.value == "${DEFAULT_RUNTIME_ID}"`),
		...["init", "agent"].flatMap((alias) => [
			requiredEnv(alias, "WARREN_RUN_ID", 'e.value == object.metadata.labels["warren.io/run-id"]'),
			requiredEnv(alias, "WARREN_BASE_BRANCH", 'e.value == "main"'),
			requiredEnv(
				alias,
				"WARREN_BRANCH",
				'e.value != "main" && e.value != "" && e.value == object.metadata.annotations["warren.io/branch"]',
			),
		]),
		...["GIT_AUTHOR", "GIT_COMMITTER"].flatMap((key) => [
			requiredEnv("agent", `${key}_NAME`, 'e.value == "Synthetic"'),
			requiredEnv("agent", `${key}_EMAIL`, 'e.value == "fixture@example.invalid"'),
		]),
		requiredEnv("init", "WARREN_WORKSPACE_PATH", 'e.value == "/workspace"'),
		requiredEnv("agent", "WARREN_WORKSPACE_PATH", 'e.value == "/workspace"'),
		requiredEnv("agent", "WARREN_API_URL", `e.value == "${callback}"`),
		requiredEnv(
			"agent",
			"WARREN_API_TOKEN",
			'e.value.startsWith("wrs1." + object.metadata.labels["warren.io/run-id"] + ".") && e.value.matches("^wrs1[.][a-zA-Z0-9_-]+[.][a-f0-9]{64}$")',
		),
	];
	return [
		{
			apiVersion,
			kind: "ValidatingAdmissionPolicy",
			metadata,
			spec: {
				failurePolicy: "Fail",
				matchConstraints: {
					resourceRules: [
						{
							apiGroups: [""],
							apiVersions: ["v1"],
							operations: ["CREATE", "UPDATE"],
							resources: ["pods", "pods/ephemeralcontainers"],
						},
					],
				},
				variables: [
					{ name: "init", expression: "object.spec.initContainers[0]" },
					{ name: "agent", expression: "object.spec.containers[0]" },
				],
				// Kubernetes requires a message for multiline validation expressions.
				validations: expressions.map((expression) => ({
					expression: expression.replace(/\r?\n[ \t]*/g, " "),
				})),
			},
		},
		{
			apiVersion,
			kind: "ValidatingAdmissionPolicyBinding",
			metadata,
			spec: {
				policyName: name,
				validationActions: ["Deny"],
				matchResources: {
					namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": runs } },
				},
			},
		},
	];
}
