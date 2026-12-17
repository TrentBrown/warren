import type { CoreV1Api, V1Pod } from "@kubernetes/client-node";
import { injectGitIdentityEnv } from "../../src/runs/spawn/git-identity.ts";
import { RuntimeAdmissionError } from "../../src/runtime/errors.ts";
import { K8sProvider } from "../../src/runtime/k8s/provider.ts";
import { type RenderedError, renderError } from "../../src/server/errors.ts";
import type { ResourcesConfig } from "../../src/warren-config/resources-config.ts";
import { check, only } from "./check.ts";
import { checkRunPod } from "./containers.ts";

export const project = "proj_rehearsal";

export function pressure(
	count: number,
	phase: "Running" | "Pending",
	sameProject = false,
): V1Pod[] {
	return Array.from({ length: count }, (_, i) => ({
		metadata: {
			namespace: "warren-runs",
			labels: {
				"warren.io/project": sameProject ? project : `other-${i}`,
				"warren.io/managed-by": "warren",
			},
		},
		status: { phase },
	}));
}

// The reason is available inside Warren. No parsing human error messages,
// and no inference that every 429 is an unambiguous pre-create refusal.
export function refusal(error: unknown, http: RenderedError = renderError(error)) {
	check(
		error instanceof RuntimeAdmissionError &&
			[
				"project_concurrency_exceeded",
				"cluster_pending_saturated",
				"queue_depth_exceeded",
			].includes(error.reason),
		"ambiguous dispatch outcome",
	);
	check(
		http.status === 429 && http.envelope.error.code === "runtime_admission_rejected",
		"unexpected admission response",
	);
	const header = http.headers?.["Retry-After"];
	const delay = Number(header);
	check(
		typeof header === "string" &&
			/^[1-9][0-9]*$/.test(header) &&
			Number.isSafeInteger(delay) &&
			delay === error.retryAfterSeconds,
		"invalid Retry-After",
	);
	return { reason: error.reason, delay };
}

export class Snapshot {
	readonly pods: V1Pod[] = [];
	background: V1Pod[] = [];
	private readonly provider: K8sProvider;
	private readonly runEnv = { WARREN_API_TOKEN: "synthetic-callback" };

	constructor(
		serverEnv: Record<string, string>,
		private readonly defaultRequestMiB = 2048,
	) {
		injectGitIdentityEnv(this.runEnv, serverEnv);
		// This is the entire API surface available to the provider. Never load
		// kubeconfig, open a socket, or run the pod or its init container.
		const api = {
			listNamespacedPod: async ({
				namespace,
				labelSelector,
			}: {
				namespace: string;
				labelSelector: string;
			}) => {
				check(
					namespace === "warren-runs" && labelSelector === "warren.io/managed-by=warren",
					"list scope",
				);
				return { items: [...this.background, ...this.pods] };
			},
			createNamespacedPod: async ({ body, namespace }: { body: V1Pod; namespace: string }) => {
				check(namespace === "warren-runs", "write namespace");
				body.status = { phase: "Pending" };
				this.pods.push(body);
				return body;
			},
		} as unknown as CoreV1Api;
		this.provider = new K8sProvider({ coreApi: () => api, serverEnv });
	}

	async attempt(
		runId: string,
		maxProjectConcurrency?: number,
		{
			projectId = project,
			projectResources,
		}: { projectId?: string; projectResources?: ResourcesConfig } = {},
	) {
		const before = this.pods.length;
		try {
			await this.provider.create({
				runId,
				projectId,
				originUrl: "https://example.invalid/demo.git",
				branch: `warren/${runId}`,
				baseBranch: "main",
				runtimeId: "claude-code",
				prompt: "offline",
				mode: "batch",
				network: "restricted",
				seedFiles: [],
				env: { ...this.runEnv },
				maxProjectConcurrency,
				projectResources,
			});
		} catch (error) {
			check(this.pods.length === before, "write on rejected create");
			return refusal(error);
		}
		const pod = only(this.pods.slice(before), "expected exactly one pod write");
		checkRunPod(pod, projectResources?.requests?.memoryMiB ?? this.defaultRequestMiB);
		check(
			pod.metadata?.labels?.["warren.io/run-id"] === runId &&
				pod.metadata.labels["warren.io/project"] === projectId,
			"pod identity",
		);
		return undefined;
	}
}
