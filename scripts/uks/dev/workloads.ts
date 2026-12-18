import type { V1Container, V1Volume } from "@kubernetes/client-node";
import { reader, sharedVolume } from "./origin.ts";
import { control, runs, type Settings } from "./settings.ts";

function required(name: string, secret: string, key: string) {
	return { name, valueFrom: { secretKeyRef: { name: secret, key, optional: false } } };
}

function values(env: Record<string, string>) {
	return Object.entries(env).map(([name, value]) => ({ name, value }));
}

function workload(
	container: V1Container,
	port: number,
	uid: number,
	path: string,
	extra: V1Volume[] = [],
) {
	const app = container.name;
	const metadata = { name: app, namespace: control };
	const labels = { app };
	const claimName = `${app}-data`;
	return [
		{
			apiVersion: "v1",
			kind: "PersistentVolumeClaim",
			metadata: { name: claimName, namespace: control },
			spec: {
				storageClassName: "warren-encrypted-retain",
				accessModes: ["ReadWriteOnce"],
				resources: { requests: { storage: "10Gi" } },
			},
		},
		{
			apiVersion: "v1",
			kind: "Service",
			metadata,
			spec: { type: "ClusterIP", selector: labels, ports: [{ port, targetPort: port }] },
		},
		{
			apiVersion: "apps/v1",
			kind: "Deployment",
			metadata,
			spec: {
				replicas: 1,
				strategy: { type: "Recreate" },
				selector: { matchLabels: labels },
				template: {
					metadata: { labels },
					spec: {
						serviceAccountName: app,
						automountServiceAccountToken: app === "warren",
						enableServiceLinks: false,
						securityContext: {
							runAsNonRoot: true,
							runAsUser: uid,
							runAsGroup: uid,
							fsGroup: uid,
							seccompProfile: { type: "RuntimeDefault" },
						},
						volumes: [{ name: "data", persistentVolumeClaim: { claimName } }, ...extra],
						containers: [
							{
								...container,
								imagePullPolicy: "Always",
								securityContext: {
									allowPrivilegeEscalation: false,
									capabilities: { drop: ["ALL"] },
								},
								resources: {
									requests: { cpu: "250m", memory: "512Mi" },
									limits: { cpu: "1", memory: "2Gi", "ephemeral-storage": "1Gi" },
								},
								volumeMounts: [
									{ name: "data", mountPath: path },
									...(container.volumeMounts ?? []),
								],
							},
						],
					},
				},
			},
		},
	];
}

export function workloads(profile: Settings) {
	const bootstrap = "init-warren";
	const sql = String.raw`\getenv password APP_PASSWORD
CREATE ROLE warren LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD :'password';
CREATE DATABASE warren OWNER warren;
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
`;
	const database: V1Container = {
		name: "postgres",
		image: profile.postgres,
		env: [
			...values({
				PGDATA: "/var/lib/postgresql/data/db",
				POSTGRES_INITDB_ARGS: "--auth-host=scram-sha-256",
			}),
			required("POSTGRES_PASSWORD", "postgres-admin", "password"),
			required("APP_PASSWORD", "warren-db", "password"),
		],
		volumeMounts: [{ name: bootstrap, mountPath: "/docker-entrypoint-initdb.d", readOnly: true }],
		readinessProbe: {
			exec: { command: ["pg_isready", "-h", "127.0.0.1", "-U", "warren", "-d", "warren"] },
		},
	};
	const server: V1Container = {
		name: "warren",
		image: profile.warren,
		volumeMounts: [reader],
		command: [
			"sh",
			"-ec",
			`for key in "$WARREN_API_TOKEN" "$DB_PASSWORD"; do
  case "$key" in *[!0-9a-f]*) exit 1 ;; esac
  test "\${#key}" = 64
done
unset DB_PASSWORD
exec warren serve`,
		],
		env: [
			required("WARREN_API_TOKEN", "warren-access", "token"),
			required("DB_PASSWORD", "warren-db", "password"),
			...values({
				WARREN_DB_URL: `postgres://warren:$(DB_PASSWORD)@postgres.${control}.svc.cluster.local:5432/warren`,
				HOME: "/tmp",
				WARREN_DATA_DIR: "/data",
				WARREN_AUTH: "token",
				WARREN_RUNTIME: "k8s",
				WARREN_BIND_HOST: "0.0.0.0",
				WARREN_BIND_PORT: "8080",
				WARREN_FORGE: "fake",
				WARREN_SCHEDULER_DISABLED: "1",
				WARREN_PLAN_RUN_DISABLED: "1",
				NODE_EXTRA_CA_CERTS: "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt",
				WARREN_GIT_AUTHOR_NAME: "Synthetic",
				WARREN_GIT_AUTHOR_EMAIL: "fixture@example.invalid",
				WARREN_K8S_NAMESPACE: runs,
				WARREN_K8S_AGENT_IMAGE: profile.synthetic,
				WARREN_K8S_INIT_IMAGE: profile.init,
				WARREN_K8S_IMAGE_PULL_POLICY: "Always",
				WARREN_K8S_AGENT_UID_DROP: "false",
				WARREN_K8S_CALLBACK_SERVICE: "warren",
				WARREN_K8S_CALLBACK_NAMESPACE: control,
				WARREN_K8S_CALLBACK_PORT: "8080",
				WARREN_K8S_MAX_QUEUE_DEPTH: "1",
				WARREN_K8S_MAX_PENDING_PODS: "1",
				WARREN_K8S_MAX_PROJECT_CONCURRENCY: "1",
				WARREN_K8S_CPU_REQUEST_MILLICORES: "250",
				WARREN_K8S_CPU_LIMIT_MILLICORES: "1000",
				WARREN_K8S_MEMORY_REQUEST_MIB: "512",
				WARREN_K8S_MEMORY_LIMIT_MIB: "1024",
				WARREN_K8S_EPHEMERAL_STORAGE_REQUEST_MIB: "512",
				WARREN_K8S_EPHEMERAL_STORAGE_LIMIT_MIB: "2048",
			}),
		],
		readinessProbe: { httpGet: { path: "/healthz", port: 8080 } },
	};
	return [
		{
			apiVersion: "v1",
			kind: "ConfigMap",
			metadata: { name: bootstrap, namespace: control },
			data: { "init.sql": sql },
		},
		...workload(database, 5432, 999, "/var/lib/postgresql/data", [
			{ name: bootstrap, configMap: { name: bootstrap } },
		]),
		...workload(server, 8080, 1000, "/data", [sharedVolume]),
	];
}
