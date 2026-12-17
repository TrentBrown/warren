import { isDeepStrictEqual } from "node:util";
import type { KubernetesObject, V1Pod, V1ResourceQuota } from "@kubernetes/client-node";
import { resource } from "./application.ts";
import { check, only } from "./check.ts";

// Apply the busy-worker assumptions to every node, even when services
// spread out. Disk is an illustrative usable budget, not a UKS measurement.
export const budget = {
	cpuMillicores: 4000 - 500 - 600,
	memoryMiB: 16384 - 1024 - 3372,
	ephemeralMiB: 24 * 1024,
};

export function burstQuota(docs: KubernetesObject[]) {
	const quota = resource<V1ResourceQuota>(
		docs,
		"ResourceQuota",
		"warren-runs-quota",
		"warren-runs",
	);
	const expected = {
		pods: "50",
		"requests.cpu": "100",
		"limits.cpu": "200",
		"requests.memory": "200Gi",
		"limits.memory": "200Gi",
	};
	check(
		docs.filter((d) => d.kind === "ResourceQuota" && d.metadata?.namespace === "warren-runs")
			.length === 1 && isDeepStrictEqual(quota.spec?.hard, expected),
		"namespace quota drift",
	);
	return {
		pods: Number(expected.pods),
		requestCpu: Number(expected["requests.cpu"]),
		limitCpu: Number(expected["limits.cpu"]),
		memoryGiB: Number(expected["requests.memory"].slice(0, -2)),
	};
}

// The init container finishes before the agent starts. Their quantities
// match, so the per-resource maximum is the size of one container.
function size(pod: V1Pod) {
	const spec = pod.spec;
	const agent = only(spec?.containers ?? [], "expected one agent");
	const init = only(spec?.initContainers ?? [], "expected one init");
	check(
		!spec?.overhead &&
			!spec?.runtimeClassName &&
			!init.restartPolicy &&
			agent.name === "agent" &&
			init.name === "workspace-init",
		"unsupported pod shape",
	);
	const memory = agent.resources?.requests?.memory;
	check(memory === "4096Mi" || memory === "8192Mi", "unsupported run memory resource");
	const shared = { memory, "ephemeral-storage": "10240Mi" };
	for (const c of [init, agent]) {
		check(
			isDeepStrictEqual(c.resources?.requests, { ...shared, cpu: "1000m" }) &&
				isDeepStrictEqual(c.resources?.limits, { ...shared, cpu: "4000m" }),
			"unexpected burst resource reservation",
		);
	}
	return Number(memory.slice(0, -2));
}

function perWorker(memoryMiB: number) {
	return Math.floor(
		Math.min(
			budget.cpuMillicores / 1000,
			budget.memoryMiB / memoryMiB,
			budget.ephemeralMiB / 10240,
		),
	);
}

export function capacity(
	pods: V1Pod[],
	quota: ReturnType<typeof burstQuota>,
	{ min, max }: { min: number; max: number },
) {
	const sizes = pods.map(size);
	const memory = sizes.reduce((a, b) => a + b, 0);
	check(
		pods.length <= quota.pods &&
			pods.length <= quota.requestCpu &&
			pods.length * 4 <= quota.limitCpu &&
			memory <= quota.memoryGiB * 1024,
		"burst exceeds empty namespace quota",
	);
	const heavy = sizes.filter((n) => n === 8192).length;
	const ordinary = sizes.length - heavy;
	const slots = perWorker(4096);
	check(
		slots === 2 && perWorker(8192) === 1 && budget.memoryMiB < 8192 + 4096,
		"unsupported capacity model",
	);
	// Ideal packing in this budget. Ordinary jobs first maximizes how
	// many can start. Real placement, fairness and timing are untested.
	function waiting(workers: number) {
		const small = Math.min(ordinary, workers * slots);
		const large = Math.min(heavy, workers - Math.ceil(small / slots));
		return pods.length - small - large;
	}
	const demand = heavy + Math.ceil(ordinary / slots);
	return {
		ordinary,
		heavy,
		admitted: pods.length,
		initialWait: waiting(min),
		peakWorkers: Math.max(min, Math.min(max, demand)),
		atCeilingWait: waiting(max),
		idleTarget: min,
	};
}
