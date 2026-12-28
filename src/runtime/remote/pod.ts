import type { V1Container, V1Pod } from "@kubernetes/client-node";
import { DEFAULT_RUNTIME_ID } from "../../registry/schema.ts";
import { podNameForRun } from "../k8s/pod-name.ts";
import type { WorkerContract } from "./profile.ts";

export const namespace = "warren-external-workers";
export const callbackPort = 8443;
export const branchFor = (id: string) => `warren/${id}`;
const fixture = "/fixtures/warren.git";
export function workerPod(c: WorkerContract, token: string): V1Pod {
	const common = {
		WARREN_RUN_ID: c.runId,
		WARREN_WORKSPACE_PATH: "/workspace",
		WARREN_BASE_BRANCH: "main",
		WARREN_BRANCH: branchFor(c.runId),
		GIT_ALLOW_PROTOCOL: "file",
		GIT_TERMINAL_PROMPT: "0",
	};
	function container(init: boolean, vars: Record<string, string>) {
		return {
			name: init ? "workspace-init" : "agent",
			image: init ? c.init : c.worker,
			imagePullPolicy: "Always",
			command: ["bun", "run", init ? "workspace:init" : "agent:run"],
			env: Object.entries({ ...common, ...vars }).map(([name, value]) => ({ name, value })),
			securityContext: {
				runAsUser: 1000,
				runAsGroup: 1000,
				runAsNonRoot: true,
				allowPrivilegeEscalation: false,
				capabilities: { drop: ["ALL"] },
			},
			resources: {
				requests: { cpu: "250m", memory: "256Mi", "ephemeral-storage": "256Mi" },
				limits: { cpu: "1", memory: "1Gi", "ephemeral-storage": "2Gi" },
			},
			volumeMounts: [
				{ name: "workspace", mountPath: "/workspace" },
				{ name: "fixture", mountPath: "/fixtures", readOnly: init },
			],
		};
	}
	const workspace = container(true, { WARREN_REPO_URL: fixture });
	const stages: V1Container[] = [workspace];
	const session = c.review ?? c.interactive;
	if (session)
		stages.push({
			name: c.review ? "review" : "interactive",
			image: session.image,
			imagePullPolicy: "Always",
			command: [
				"/usr/local/bin/python3",
				"-IB",
				c.review ? "/opt/review.py" : "/opt/session.py",
				"wait",
			],
			securityContext: { ...workspace.securityContext, readOnlyRootFilesystem: true },
			resources: workspace.resources,
			volumeMounts: [{ name: "session", mountPath: "/tmp" }],
			env: [
				{ name: "TASK_RUN", value: c.runId },
				{
					name: "TASK_UID",
					valueFrom: { fieldRef: { apiVersion: "v1", fieldPath: "metadata.uid" } },
				},
				{ name: "HTTPS_PROXY", value: `http://${session.proxyIp}:3128` },
				...(c.review ? [{ name: "TASK_SHA256", value: c.review.packetSha256 }] : []),
			],
		});
	return {
		apiVersion: "v1",
		kind: "Pod",
		metadata: { namespace, name: podNameForRun(c.runId), labels: { "warren.io/run-id": c.runId } },
		spec: {
			serviceAccountName: "default",
			...(c.pullSecret && { imagePullSecrets: [{ name: c.pullSecret }] }),
			automountServiceAccountToken: false,
			enableServiceLinks: false,
			restartPolicy: "Never",
			activeDeadlineSeconds: 600,
			dnsPolicy: "None",
			dnsConfig: { nameservers: ["127.0.0.1"] },
			securityContext: {
				seccompProfile: { type: "RuntimeDefault" },
				fsGroup: 1000,
				...(session && { supplementalGroupsPolicy: "Strict" }),
			},
			volumes: [
				{ name: "workspace", emptyDir: { sizeLimit: "1Gi" } },
				{ name: "fixture", persistentVolumeClaim: { claimName: "fixture" } },
				...(session
					? [{ name: "session", emptyDir: { medium: "Memory", sizeLimit: "256Mi" } }]
					: []),
			],
			initContainers: stages,
			containers: [
				container(false, {
					WARREN_AGENT_RUNTIME: DEFAULT_RUNTIME_ID,
					WARREN_API_TOKEN: token,
					WARREN_API_URL: `https://${c.callbackIp}:${callbackPort}`,
					WARREN_CALLBACK_CA: c.callbackCa,
					WARREN_FIXTURE_BASE: c.base,
					GIT_AUTHOR_NAME: "Synthetic",
					GIT_AUTHOR_EMAIL: "fixture@example.invalid",
					GIT_COMMITTER_NAME: "Synthetic",
					GIT_COMMITTER_EMAIL: "fixture@example.invalid",
				}),
			],
		},
	};
}
