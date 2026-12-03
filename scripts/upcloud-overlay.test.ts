// Guards the UpCloud (UKS) overlay's private, subscription-only shape
// (TrentBrown/warren#1).
//
// The overlay must never render a placeholder Secret, an Ingress, or a
// `type: LoadBalancer` Service (on UKS each one bills a managed load
// balancer, and the console must stay tailnet-only). It must include the
// in-cluster Postgres without the GKE-only backup layer, and it must wire
// runs to a Claude subscription token, not an API key.
//
// Like kind-overlay-secrets.test.ts, the render here is a minimal kustomize:
// base resources plus the component's resources, minus the overlay's
// `$patch: delete` targets. Deletion is the only patch kind that removes a
// resource, so that is faithful for the object-set assertions. The env
// assertions read the overlay's Deployment patch directly. A full
// `kubectl kustomize deploy/k8s/overlays/upcloud` render is the operator
// check; CI has no kubectl.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load, loadAll } from "js-yaml";

const REPO_ROOT = resolve(import.meta.dir, "..");
const OVERLAY_DIR = resolve(REPO_ROOT, "deploy/k8s/overlays/upcloud");

interface Kustomization {
	resources?: string[];
	components?: string[];
	images?: Array<{ name?: string; newName?: string }>;
	patches?: Array<{ target?: { kind?: string; name?: string }; patch?: string }>;
}

interface K8sDoc {
	kind?: string;
	metadata?: { name?: string };
	spec?: { type?: string };
}

interface EnvVar {
	name: string;
	value?: string;
	valueFrom?: { secretKeyRef?: { name?: string; key?: string; optional?: boolean } };
	$patch?: string;
}

function readKustomization(dir: string): Kustomization {
	return load(readFileSync(resolve(dir, "kustomization.yaml"), "utf8")) as Kustomization;
}

function docsUnder(dir: string): K8sDoc[] {
	const kustomization = readKustomization(dir);
	return (kustomization.resources ?? []).flatMap(
		(res) => loadAll(readFileSync(resolve(dir, res), "utf8")) as K8sDoc[],
	);
}

const overlay = readKustomization(OVERLAY_DIR);

function renderObjects(): K8sDoc[] {
	const docs = [
		...docsUnder(resolve(OVERLAY_DIR, overlay.resources?.[0] ?? "")),
		...(overlay.components ?? []).flatMap((c) => docsUnder(resolve(OVERLAY_DIR, c))),
	];
	const deletes = (overlay.patches ?? []).filter((p) => (p.patch ?? "").includes("$patch: delete"));
	return docs.filter(
		(doc) =>
			!deletes.some((p) => p.target?.kind === doc.kind && p.target?.name === doc.metadata?.name),
	);
}

function deploymentEnv(): EnvVar[] {
	for (const p of overlay.patches ?? []) {
		if (p.target !== undefined || p.patch === undefined) continue;
		const doc = load(p.patch) as {
			kind?: string;
			spec?: { template?: { spec?: { containers?: Array<{ env?: EnvVar[] }> } } };
		};
		if (doc.kind === "Deployment") return doc.spec?.template?.spec?.containers?.[0]?.env ?? [];
	}
	throw new Error("upcloud overlay has no Deployment env patch");
}

describe("upcloud overlay (TrentBrown/warren#1)", () => {
	const objects = renderObjects();
	const env = deploymentEnv();
	const byName = (name: string) => env.find((e) => e.name === name);

	test("renders no Secret, Ingress or LoadBalancer Service", () => {
		expect(objects.filter((d) => d.kind === "Secret")).toEqual([]);
		expect(objects.filter((d) => d.kind === "Ingress")).toEqual([]);
		expect(objects.filter((d) => d.spec?.type === "LoadBalancer")).toEqual([]);
		expect(JSON.stringify(objects)).not.toContain("REPLACE_ME");
	});

	test("includes in-cluster Postgres without the GKE backup layer", () => {
		expect(objects.some((d) => d.kind === "StatefulSet" && d.metadata?.name === "postgres")).toBe(
			true,
		);
		const names = objects.map((d) => d.metadata?.name);
		expect(names).not.toContain("postgres-backup");
		expect(names).not.toContain("postgres-backup-config");
	});

	test("points every image at a GHCR placeholder", () => {
		expect(overlay.images?.find((i) => i.name === "warren")?.newName).toBe("ghcr.io/OWNER/warren");
		expect(byName("WARREN_K8S_AGENT_IMAGE")?.value).toStartWith("ghcr.io/OWNER/warren-agent:");
		expect(byName("WARREN_K8S_INIT_IMAGE")?.value).toStartWith(
			"ghcr.io/OWNER/warren-workspace-init:",
		);
	});

	test("caps per-project concurrency at 3", () => {
		expect(byName("WARREN_K8S_MAX_PROJECT_CONCURRENCY")?.value).toBe("3");
	});

	test("wires the subscription token and removes the API key", () => {
		expect(byName("CLAUDE_CODE_OAUTH_TOKEN")?.valueFrom?.secretKeyRef).toEqual({
			name: "warren-secrets",
			key: "claude-code-oauth-token",
			optional: true,
		});
		expect(byName("ANTHROPIC_API_KEY")?.$patch).toBe("delete");
	});

	test("attaches the GHCR pull secret to the control-plane ServiceAccount", () => {
		const saPatch = (overlay.patches ?? [])
			.map((p) => (p.target === undefined && p.patch !== undefined ? load(p.patch) : undefined))
			.find((doc) => (doc as { kind?: string } | undefined)?.kind === "ServiceAccount") as
			| { metadata?: { name?: string }; imagePullSecrets?: Array<{ name?: string }> }
			| undefined;
		expect(saPatch?.metadata?.name).toBe("warren");
		expect(saPatch?.imagePullSecrets).toEqual([{ name: "ghcr-pull" }]);
	});

	test("keeps real deployment values out of the template", () => {
		expect(byName("WARREN_GIT_AUTHOR_EMAIL")?.value).toStartWith("CHANGE_ME+");
		const ignored = readFileSync(resolve(REPO_ROOT, ".gitignore"), "utf8");
		expect(ignored).toContain("deploy/k8s/overlays/upcloud-live/");
	});
});
