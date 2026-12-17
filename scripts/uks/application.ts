import type {
	KubernetesObject,
	V1Deployment,
	V1PersistentVolumeClaim,
	V1PodTemplateSpec,
	V1ResourceQuota,
	V1Role,
	V1RoleBinding,
	V1Service,
	V1ServiceAccount,
	V1StatefulSet,
} from "@kubernetes/client-node";
import { check, only } from "./check.ts";
import { credential, named } from "./containers.ts";
import { controlEnvironment } from "./control.ts";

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

export function inspectApplication(
	docs: KubernetesObject[],
	profile: "normal" | "burst" = "normal",
) {
	checkSurface(docs);
	resource(docs, "Namespace", "warren");
	resource(docs, "Namespace", "warren-runs");
	const quota = resource<V1ResourceQuota>(
		docs,
		"ResourceQuota",
		"warren-runs-quota",
		"warren-runs",
	);
	check(
		quota.spec?.hard?.pods === "50" &&
			!quota.spec.scopes?.length &&
			!quota.spec.scopeSelector?.matchExpressions?.length,
		"namespace-wide run pod quota",
	);
	const db = resource<V1StatefulSet>(docs, "StatefulSet", "postgres", "warren");
	storage(docs, db);
	const control = resource<V1Deployment>(docs, "Deployment", "warren", "warren").spec?.template;
	check(control?.spec && db.spec, "application templates");
	callback(resource<V1Service>(docs, "Service", "warren", "warren"), control, db.spec.template);
	return controlEnvironment(
		control.spec,
		resource<V1ServiceAccount>(docs, "ServiceAccount", "warren", "warren"),
		resource<V1Role>(docs, "Role", "warren-run-pods", "warren-runs"),
		resource<V1RoleBinding>(docs, "RoleBinding", "warren-run-pods", "warren-runs"),
		profile,
	);
}
