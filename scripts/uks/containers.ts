import type { V1Container, V1Pod } from "@kubernetes/client-node";
import { check, only } from "./check.ts";

export function named<T extends { name: string }>(items: T[] | undefined, name: string): T {
	return only(
		(items ?? []).filter((i) => i.name === name),
		"missing or duplicate container or variable",
	);
}

export function credential(c: V1Container, variable: string, name: string, key: string) {
	const entry = named(c.env, variable);
	const ref = entry.valueFrom?.secretKeyRef;
	check(
		entry.value === undefined && ref?.name === name && ref.key === key,
		"incorrect Secret reference",
	);
}

export function literals(c: V1Container) {
	const entries = c.env ?? [];
	check(
		new Set(entries.map((e) => e.name)).size === entries.length,
		"duplicate environment variable",
	);
	const env: Record<string, string> = Object.create(null);
	for (const e of entries) {
		if (e.value === undefined) continue;
		check(typeof e.value === "string" && !e.valueFrom, "invalid literal");
		env[e.name] = e.value;
	}
	return env;
}

export function checkRunPod(pod: V1Pod, expectedMemoryMiB = 2048) {
	const spec = pod.spec;
	check(
		pod.metadata?.namespace === "warren-runs" &&
			pod.metadata.labels?.["warren.io/network"] === "restricted",
		"run isolation",
	);
	check(spec && spec.automountServiceAccountToken === false, "run token mount");
	check(
		(spec.serviceAccountName ?? "default") === "default" &&
			!spec.serviceAccount &&
			!spec.imagePullSecrets?.length,
		"run must inherit default pull credentials",
	);
	const init = named(spec.initContainers, "workspace-init");
	const agent = named(spec.containers, "agent");
	const requests = agent.resources?.requests;
	check(
		requests?.cpu === "1000m" &&
			requests.memory === `${String(expectedMemoryMiB)}Mi` &&
			requests["ephemeral-storage"] === "10240Mi",
		"run resource requests",
	);
	check(
		init.image === "registry.invalid/rehearsal/warren-workspace-init:offline-v1" &&
			agent.image === "registry.invalid/rehearsal/warren-agent:offline-v1",
		"run images",
	);
	for (const c of [agent, init]) {
		check(c.imagePullPolicy === "Always", "run pull policy");
		credential(c, "WARREN_GIT_TOKEN", "warren-git-token", "token");
	}
	credential(agent, "CLAUDE_CODE_OAUTH_TOKEN", "warren-anthropic-key", "oauth-token");
	const env = literals(agent);
	for (const role of ["AUTHOR", "COMMITTER"]) {
		check(
			env[`GIT_${role}_NAME`] === "warren-rehearsal" &&
				env[`GIT_${role}_EMAIL`] === "rehearsal@example.invalid",
			"agent Git identity",
		);
	}
	check(env.WARREN_API_URL === "http://warren.warren.svc.cluster.local:8080", "agent callback URL");
}
