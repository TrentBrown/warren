import { spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { KubernetesObject } from "@kubernetes/client-node";
import { isScalar, parse, parseAllDocuments, parseDocument } from "yaml";
import { z } from "zod";
import { check } from "./check.ts";
import { checkPilot, overlay as pilotOverlay } from "./pilot/overlay.ts";
import type { Profile } from "./pilot/profile.ts";

export const fixture = {
	cluster_id: "00000000-0000-4000-8000-000000000010",
	groups: { workers: { min: 2, max: 10 } },
};

export function readPlan(input: string, max: 3 | 10 | 20 = 10): typeof fixture {
	// Require JSON syntax, then check the original mapping nodes. JSON.parse
	// alone silently keeps just the last occurrence of a duplicate key.
	const plan: unknown = JSON.parse(input);
	const doc = parseDocument(input, { schema: "json", uniqueKeys: true, logLevel: "error" });
	check(!doc.errors.length, "duplicate or ambiguous mock plan members");
	const expected = { cluster_id: fixture.cluster_id, groups: { workers: { min: 2, max } } };
	check(isDeepStrictEqual(plan, expected), "expected the UKS mock plan");
	// JSON.parse can round a fractional bound into an allowed integer.
	for (const key of ["min", "max"] as const) {
		const token = doc.getIn(["groups", "workers", key], true);
		check(
			isScalar(token) && token.source === String(expected.groups.workers[key]),
			"expected canonical integer worker counts",
		);
	}
	return expected;
}

// A kustomization can fetch remote bases, schemas or patches, even when the
// top-level overlay looks local. Reconstruct only the reviewed graph.
const graph: Record<string, { resources: string[]; components?: string[] }> = {
	base: {
		resources: [
			"namespaces.yaml",
			"serviceaccount.yaml",
			"rbac.yaml",
			"resourcequota.yaml",
			"networkpolicy.yaml",
			"secrets.yaml",
			"pvc.yaml",
			"deployment.yaml",
			"service.yaml",
			"ingress.yaml",
		],
	},
	"components/postgres": {
		resources: [
			"statefulset.yaml",
			"service.yaml",
			"secret.yaml",
			"networkpolicy.yaml",
			"backup/serviceaccount.yaml",
			"backup/configmap.yaml",
			"backup/cronjob.yaml",
		],
	},
	"overlays/upcloud": { resources: ["../../base"], components: ["../../components/postgres"] },
	"overlays/upcloud-rehearsal": { resources: ["../upcloud"] },
};
const burstGraph: typeof graph = {
	"components/upcloud-burst": { resources: [] },
	"overlays/upcloud-burst-rehearsal": {
		resources: ["../upcloud-rehearsal"],
		components: ["../../components/upcloud-burst"],
	},
};
const overlay = z.strictObject({
	apiVersion: z.string(),
	kind: z.enum(["Kustomization", "Component"]),
	resources: z.array(z.string()),
	components: z.array(z.string()).optional(),
	images: z
		.array(z.strictObject({ name: z.string(), newName: z.string(), newTag: z.string() }))
		.optional(),
	patches: z
		.array(
			z.strictObject({
				target: z.strictObject({ kind: z.string(), name: z.string() }).optional(),
				patch: z
					.string()
					.refine(
						(value) =>
							z.record(z.string(), z.unknown()).safeParse(parse(value, { logLevel: "error" }))
								.success,
					),
			}),
		)
		.optional(),
});

function regularFile(path: string) {
	check(realpathSync(path) === path, "unexpected link in render inputs");
	check(statSync(path).isFile(), "expected regular manifest");
}

function localFile(path: string) {
	regularFile(path);
	return readFileSync(path, "utf8");
}

// Match the default renderer inputs. Check before either subprocess starts.
export function checkAddonInputs(dir: string) {
	for (const file of ["autoscaler-rbac.yaml", "cluster-autoscaler.yaml"])
		regularFile(join(dir, file));
}

export function stageInputs(root: string, dir: string, profile: "normal" | "burst" = "normal") {
	const inputs = profile === "burst" ? { ...graph, ...burstGraph } : graph;
	for (const [name, expected] of Object.entries(inputs)) {
		const source = join(root, name);
		const dest = join(dir, name);
		const spec = overlay.parse(
			parse(localFile(join(source, "kustomization.yaml")), { logLevel: "error" }),
		);
		check(
			isDeepStrictEqual(spec.resources, expected.resources) &&
				isDeepStrictEqual(spec.components, expected.components),
			"unexpected Kustomize reference",
		);
		mkdirSync(dest, { recursive: true });
		writeFileSync(join(dest, "kustomization.yaml"), JSON.stringify(spec));
		for (const file of expected.resources.filter((path) => path.endsWith(".yaml"))) {
			mkdirSync(dirname(join(dest, file)), { recursive: true });
			writeFileSync(join(dest, file), localFile(join(source, file)));
		}
	}
}

function render(dir: string, command: string, args: string[], input = ""): KubernetesObject[] {
	const result = spawnSync(command, args, {
		input,
		encoding: "utf8",
		cwd: dir,
		env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, KUBECONFIG: "/dev/null" },
	});
	check(result.status === 0 && result.stdout.trim(), "local Kustomize render failed");
	return parseAllDocuments(result.stdout).map((doc) => {
		check(!doc.errors.length, "invalid rendered YAML");
		return doc.toJS() as KubernetesObject;
	});
}

export function renderExample(
	plan: typeof fixture,
	root = join(import.meta.dir, "../../deploy/k8s"),
	profile: "normal" | "burst" = "normal",
) {
	const dir = mkdtempSync(join(tmpdir(), "warren-rehearsal-"));
	try {
		stageInputs(root, dir, profile);
		checkAddonInputs(join(import.meta.dir, "../../deploy/k8s/overlays/upcloud/addons"));
		const application = render(dir, "kubectl", [
			"kustomize",
			join(
				dir,
				profile === "burst" ? "overlays/upcloud-burst-rehearsal" : "overlays/upcloud-rehearsal",
			),
		]);
		const addons = render(
			dir,
			process.execPath,
			["--no-env-file", join(import.meta.dir, "../render-upcloud-addons.ts")],
			JSON.stringify(plan),
		);
		return { application, addons };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

// Only render a locally generated child. Never use paths or patches from
// operator files as Kustomize inputs.
export function renderPilot(profile: Profile) {
	const dir = mkdtempSync(join(tmpdir(), "warren-pilot-"));
	try {
		stageInputs(join(import.meta.dir, "../../deploy/k8s"), dir);
		const live = join(dir, "overlays/upcloud-live");
		mkdirSync(live);
		const contents = `${JSON.stringify(pilotOverlay(profile), null, 2)}\n`;
		writeFileSync(join(live, "kustomization.yaml"), contents);
		checkPilot(render(dir, "kubectl", ["kustomize", live]), profile);
		return contents;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
