import type { CoreV1Api, V1Deployment, V1Pod } from "@kubernetes/client-node";
import { DEFAULT_RUNTIME_ID } from "../../../src/registry/schema.ts";
import { injectGitIdentityEnv } from "../../../src/runs/spawn/git-identity.ts";
import { createHmacRunTokenMinter } from "../../../src/runs/spawn/run-token.ts";
import { K8sProvider } from "../../../src/runtime/k8s/provider.ts";
import { check, only } from "../check.ts";
import { resource } from "../manifest.ts";
import { render } from "./render.ts";
import { control, runs } from "./settings.ts";

export async function rehearsal(input: string, runId = "run_offline") {
	const { items } = render([], input);
	const template = resource<V1Deployment>(items, "Deployment", "warren", control).spec?.template;
	const env = only(template?.spec?.containers ?? [], "missing server").env ?? [];
	const serverEnv = Object.fromEntries(
		env.flatMap((e) => (e.value === undefined ? [] : [[e.name, e.value]])),
	);
	const runEnv = { WARREN_API_TOKEN: createHmacRunTokenMinter("fixture").mint(runId) };
	injectGitIdentityEnv(runEnv, serverEnv);
	const pods: V1Pod[] = [];
	// No real client or credentials. Capture exactly what the provider would send.
	const api = {
		listNamespacedPod: async () => ({ items: [] }),
		createNamespacedConfigMap: async () => ({}),
		createNamespacedPod: async ({ body, namespace }: { body: V1Pod; namespace: string }) => {
			check(namespace === runs, "wrong pod namespace");
			pods.push(body);
			return body;
		},
	} as unknown as CoreV1Api;
	const provider = new K8sProvider({
		coreApi: () => api,
		serverEnv,
		mintGitCredential: async () => "fake-credential",
	});
	await provider.create({
		runId,
		originUrl: "fake://synthetic/fixture",
		branch: "warren/synthetic",
		baseBranch: "main",
		runtimeId: DEFAULT_RUNTIME_ID,
		prompt: "offline fixture",
		mode: "batch",
		network: "none",
		seedFiles: [{ path: ".warren/agent.json", contents: "{}" }],
		env: runEnv,
	});
	return {
		pod: only(pods, "expected one pod"),
		serverEnv,
		items,
		enabled: render(["--allow-one-synthetic", "--verified-retained-origin"], input).items,
	};
}

if (import.meta.main) {
	if (process.argv.length !== 2) {
		console.error("Rehearsal accepts no arguments");
		process.exitCode = 1;
	} else {
		console.log(JSON.stringify(await rehearsal(await Bun.stdin.text())));
	}
}
