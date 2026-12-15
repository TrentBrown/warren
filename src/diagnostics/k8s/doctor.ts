import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { isDeepStrictEqual, promisify } from "node:util";
import { z } from "zod";
import { WarrenClient } from "../../client/index.ts";
import { isTerminalRunState } from "../../core/wire.ts";
import { createHmacRunTokenMinter } from "../../runs/spawn/run-token.ts";
import { DEFAULT_K8S_NAMESPACE, podNameForRun } from "../../runtime/k8s/pod-spec.ts";
import type { DiagnosticCheck, EnvLike } from "../checks.ts";
import { type Kubectl, probeSubjects } from "./probes.ts";
import { CONTROL, check, PEER, runtimeChecks, subjects, validatePolicies } from "./subjects.ts";

const dnsLabel = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
const className = z
	.string()
	.max(253)
	.refine((name) => name.split(".").every((part) => dnsLabel.safeParse(part).success));
const runId = z.string().regex(/^run_[a-zA-Z0-9_-]{1,58}[a-zA-Z0-9]$/);
export const options = z
	.object({
		context: z
			.string()
			.min(1)
			.regex(/^[^\s-]\S*$/),
		namespace: dnsLabel.default(DEFAULT_K8S_NAMESPACE),
		runId,
		terminalRunId: runId,
		port: z
			.string()
			.regex(/^[1-9]\d{0,4}$/)
			.refine((p) => Number(p) <= 65535),
		agentProcess: z
			.string()
			.regex(/^[a-zA-Z0-9._-]{1,15}$/)
			.default("claude"),
		policies: z.string().trim().min(1),
		runtimeClass: className.optional(),
	})
	.refine((o) => o.runId !== o.terminalRunId);
type Target = z.infer<typeof options>;

const execute = promisify(execFile);
export function kubectl(context: string, env: EnvLike, timeout = 15000): Kubectl {
	// Pass only prerequisites of the trusted kubectl context. In particular
	// WARREN_API_TOKEN must never reach exec plugins or kubectl diagnostics.
	const childEnv = { PATH: env.PATH, HOME: env.HOME, KUBECONFIG: env.KUBECONFIG };
	return async (namespace, args) => {
		const { stdout } = await execute(
			"kubectl",
			["--context", context, "--namespace", namespace, "--request-timeout=12s", ...args],
			{ env: childEnv, timeout, killSignal: "SIGKILL", maxBuffer: 2 * 1024 * 1024 },
		);
		return JSON.parse(stdout);
	};
}

async function snapshot(kube: Kubectl, o: Target) {
	const pods = [podNameForRun(o.runId), PEER, CONTROL].map((name) =>
		kube(o.namespace, ["get", "pod", name, "-o", "json"]),
	);
	const service = kube("default", ["get", "service", "kubernetes", "-o", "json"]);
	return subjects(await Promise.all([...pods, service]), o.namespace, o.runId);
}

async function runtimeClass(kube: Kubectl, o: Target, selected?: string) {
	if (!selected && !o.runtimeClass) return true;
	if (
		!selected ||
		!className.safeParse(selected).success ||
		(o.runtimeClass && selected !== o.runtimeClass)
	)
		return false;
	const resource = await kube(o.namespace, ["get", "runtimeclass", selected, "-o", "json"]);
	return z
		.object({
			kind: z.literal("RuntimeClass"),
			metadata: z.object({ name: z.literal(selected), deletionTimestamp: z.never().optional() }),
			handler: z.string().trim().min(1),
		})
		.safeParse(resource).success;
}

export function warren(o: Target, token: string, timeout = 5000) {
	const config = { baseUrl: `http://127.0.0.1:${o.port}`, token };
	const request = (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
		fetch(url, {
			...init,
			redirect: "error",

			signal: AbortSignal.timeout(timeout),
		});
	const client = new WarrenClient({
		config,
		fetch: Object.assign(request, { preconnect: fetch.preconnect }),
	});
	return {
		async states() {
			const [active, past] = await Promise.all([
				client.getRun(o.runId),
				client.getRun(o.terminalRunId),
			]);
			if (
				active.id !== o.runId ||
				active.state !== "running" ||
				past.id !== o.terminalRunId ||
				!isTerminalRunState(past.state)
			) {
				throw new Error("unexpected run state");
			}
			return past.state;
		},
		async terminal() {
			const scoped = createHmacRunTokenMinter(token).mint(o.terminalRunId);
			const result = await request(`${config.baseUrl}/runs/${o.terminalRunId}/inbox`, {
				headers: { authorization: `Bearer ${scoped}` },
			});
			if (result.status !== 401) return false;
			const body = await result.json();
			return z
				.object({
					error: z.object({
						code: z.literal("unauthorized"),
						message: z.literal("run-scoped token is no longer valid (run terminal)"),
					}),
				})
				.safeParse(body).success;
		},
	};
}

async function loadPolicies(o: Target) {
	const info = await stat(o.policies);
	if (!info.isFile() || info.size > 1024 * 1024)
		throw new Error("expected a small policy snapshot");
	validatePolicies(JSON.parse(await readFile(o.policies, "utf8")), o.namespace);
}

// Never interpolate raw HTTP, pod or subprocess errors. GET pod can contain
// credentials even when the probe itself printed only booleans.
export async function diagnose(
	o: Target,
	token: string,
	kube: Kubectl,
): Promise<DiagnosticCheck[]> {
	const api = warren(o, token);
	const checks: DiagnosticCheck[] = [];
	let stage = "policies";
	let hint = "Capture the two standard Warren NetworkPolicies in the run namespace as a JSON list.";
	try {
		await loadPolicies(o);
		stage = "run_state";
		hint = "Check the private forward, V1 base key and live and terminal run IDs.";
		const terminal = await api.states();
		stage = "subjects";
		hint = "Check kubectl access, restricted run, peer, same-node control, and Kubernetes Service.";
		const before = await snapshot(kube, o);
		checks.push(check(stage, true, hint));
		stage = "runtime_class";
		hint = "Check the requested or selected RuntimeClass and read access.";
		checks.push(check(stage, await runtimeClass(kube, o, before.live.spec.runtimeClassName), hint));
		stage = "probes";
		hint = "Check pods/exec permission, Bun, process visibility and witness readiness.";
		const observations = await probeSubjects(kube, before, o.agentProcess);
		stage = "terminal_token";
		hint = "Check V1 signing configuration and terminal callback rejection.";
		const rejected = await api.terminal();
		stage = "continuity";
		hint = "Repeat with stable pods, containers, addresses and run states.";
		const after = await snapshot(kube, o);
		if (!isDeepStrictEqual(before, after) || terminal !== (await api.states()))
			throw new Error("changed");
		checks.push(
			...observations.checks,
			...runtimeChecks(before.live, observations.tokenAbsent),
			check(
				"terminal_token",
				rejected,
				"Confirm V1 operator key and terminal-specific 401 on the callback.",
			),
			check(stage, true, hint),
		);
	} catch {
		checks.push(check(stage, false, hint));
	}
	return checks;
}
