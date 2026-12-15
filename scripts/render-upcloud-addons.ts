// Read only the non-secret "addons" output from OpenTofu. kubectl kustomize
// needs local files, so stage a private copy and leave the checkout untouched.
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";

const source = join(import.meta.dir, "../deploy/k8s/overlays/upcloud/addons");
const counts = z
	.strictObject({ min: z.int().positive(), max: z.int().positive() })
	.refine(({ min, max }) => min <= max, "Minimum exceeds maximum");
const addons = z.strictObject({
	cluster_id: z.guid(),
	groups: z
		.record(z.string().regex(/^[a-z]([a-z0-9-]*[a-z0-9])?$/), counts)
		.refine((groups) => Object.keys(groups).length > 0, "Missing worker groups"),
});

function warmImages(value: string) {
	const [owner, tag, extra] = value.split(":");
	if (
		!owner ||
		owner.length > 39 ||
		!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(owner) ||
		!tag ||
		!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(tag) ||
		tag === "REPLACE_IMAGE_TAG" ||
		extra !== undefined
	) {
		throw new Error("--warm requires a lower-case GHCR owner and a tag (owner:tag)");
	}
	return ["warren-agent", "warren-workspace-init"].map((image) => ({
		name: `ghcr.io/OWNER/${image}`,
		newName: `ghcr.io/${owner}/${image}`,
		newTag: tag,
	}));
}

async function render() {
	const { values } = parseArgs({
		options: { warm: { type: "string" }, gvisor: { type: "boolean" } },
		strict: true,
		allowPositionals: false,
	});
	const input = addons.parse(JSON.parse(await Bun.stdin.text()));
	const args: string[] = [];
	let total = 0;
	for (const [name, { min, max }] of Object.entries(input.groups)) {
		args.push(`--nodes=${min}:${max}:${name}`);
		total += max;
	}
	if (!Number.isSafeInteger(total)) throw new Error("Invalid total node limit");
	args.push(`--max-nodes-total=${total}`);

	const resources = ["autoscaler-rbac.yaml", "cluster-autoscaler.yaml"];
	if (values.gvisor) resources.push("gvisor-installer.yaml");
	if (values.warm !== undefined) resources.push("overprovisioning.yaml");
	const container = {
		name: "cluster-autoscaler",
		env: [{ name: "UPCLOUD_CLUSTER_ID", value: input.cluster_id }],
		args,
	};
	const patch = {
		apiVersion: "apps/v1",
		kind: "Deployment",
		metadata: { name: "cluster-autoscaler", namespace: "kube-system" },
		spec: { template: { spec: { containers: [container] } } },
	};
	const overlay = {
		apiVersion: "kustomize.config.k8s.io/v1beta1",
		kind: "Kustomization",
		resources,
		patches: [{ patch: JSON.stringify(patch) }],
		images: values.warm === undefined ? [] : warmImages(values.warm),
	};

	const dir = mkdtempSync(join(tmpdir(), "warren-addons-"));
	try {
		for (const file of resources) copyFileSync(join(source, file), join(dir, file));
		writeFileSync(join(dir, "kustomization.yaml"), JSON.stringify(overlay));
		const result = Bun.spawnSync(["kubectl", "kustomize", dir], { stderr: "inherit" });
		if (!result.success) throw new Error("kubectl kustomize failed");
		const yaml = result.stdout.toString();
		if (!yaml.trim() || /\$\{UPCLOUD_CLUSTER_ID\}|ghcr\.io\/OWNER\/|REPLACE_IMAGE_TAG/.test(yaml)) {
			throw new Error("Incomplete add-on render");
		}
		process.stdout.write(yaml);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

try {
	await render();
} catch (error) {
	console.error("Cannot render UKS add-ons:", error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
