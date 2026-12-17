import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture } from "./mock-plan.ts";
import { documents, inspectAddons, inspectPlan } from "./pilot-a.ts";
import { inspectLoad } from "./pilot-a-load.ts";

const deploy = join(import.meta.dir, "../../deploy/upcloud");
const cli = join(deploy, "check-pilot-a.sh");
const payload = readFileSync(join(deploy, "pilot-a/load.yaml"), "utf8");
test("pilot A accepts only the bounded synthetic workload", () => {
	expect(() => inspectLoad(documents(payload))).not.toThrow();
	for (const [before, after] of [
		["name: pilot-a", "name: default"],
		["podSelector: {}", "podSelector: {matchLabels: {app: other}}"],
		["replicas: 3", "replicas: 4"],
		["app: seats", "app: other"],
		["requiredDuring", "preferredDuring"],
		["kubernetes.io/hostname", "zone"],
		["automountServiceAccountToken: false", "automountServiceAccountToken: true"],
		["enableServiceLinks: false", "hostNetwork: true"],
		["memory: 4Gi", "memory: 2Gi"],
		['limits: {cpu: "1"', 'limits: {cpu: "2"'],
		["ephemeral-storage: 10Gi", "ephemeral-storage: 1Gi"],
		["allowPrivilegeEscalation: false", "privileged: true"],
		["name: pause", "name: pause\n          envFrom: [{secretRef: {name: test}}]"],
		["image: registry", "image: unexpected"],
		["replicas: 3", "replicas: 1\n  replicas: 3"],
	] as const) {
		const changed = payload.replace(before, after);
		expect(changed).not.toBe(payload);
		expect(() => inspectLoad(documents(changed))).toThrow();
	}
	expect(() => inspectLoad(documents(`${payload}\n---\nkind: Secret`))).toThrow();
});

const addons = { ...fixture, groups: { workers: { min: 2, max: 3 } } };
function plan() {
	const create = (address: string, after: object) => ({
		address,
		change: { actions: ["create"], after },
	});
	return {
		resource_changes: [
			create("upcloud_router.uks", { id: "r", name: "pilot-a-example-router" }),
			create("upcloud_network.uks", {
				id: "n",
				router: "r",
				name: "pilot-a-example-network",
				zone: "us-chi1",
				ip_network: [
					{ family: "IPv4", address: "172.25.90.0/24", dhcp: true, dhcp_default_route: false },
				],
			}),
			create("upcloud_kubernetes_cluster.warren", {
				id: fixture.cluster_id,
				name: "pilot-a-example",
				plan: "dev-md",
				zone: "us-chi1",
				network: "n",
				fetch_kubeconfig: false,
				control_plane_ip_filter: ["172.25.90.0/24", "192.0.2.10/32"],
			}),
			create('upcloud_kubernetes_node_group.workers["workers"]', {
				cluster: fixture.cluster_id,
				name: "workers",
				node_count: 2,
				plan: "STARTER-4xCPU-16GB",
			}),
		],
		output_changes: { addons: { after: structuredClone(addons) } },
	};
}

test("mock plan requires exact resources, topology, access and bounds", () => {
	expect(inspectPlan(plan())).toEqual(addons);
	const extra = plan();
	extra.resource_changes.push(...plan().resource_changes);
	expect(() => inspectPlan(extra)).toThrow();
	for (const [index, patch] of [
		[1, { router: "elsewhere" }],
		[2, { fetch_kubeconfig: true }],
		[2, { control_plane_ip_filter: ["0.0.0.0/0"] }],
		[2, { zone: "other" }],
		[3, { node_count: 3 }],
		[3, { plan: "other" }],
	] as const) {
		const wrong = plan();
		const row = wrong.resource_changes[index];
		if (!row) throw Error("expected fixture");
		Object.assign(row.change.after, patch);
		expect(() => inspectPlan(wrong)).toThrow();
	}
	const wide = plan();
	wide.output_changes.addons.after.groups.workers.max = 20;
	expect(() => inspectPlan(wide)).toThrow();
});

function render() {
	const result = spawnSync(
		process.execPath,
		["--no-env-file", join(import.meta.dir, "../render-upcloud-addons.ts")],
		{
			input: JSON.stringify(addons),
			encoding: "utf8",
			env: { PATH: process.env.PATH, KUBECONFIG: "/dev/null" },
		},
	);
	expect(result.status).toBe(0);
	return result.stdout;
}

test("preview and renderer import no Warren runtime", async () => {
	const result = await Bun.build({
		entrypoints: [
			join(import.meta.dir, "pilot-a.ts"),
			join(import.meta.dir, "../render-upcloud-addons.ts"),
		],
		root: join(import.meta.dir, "../.."),
		target: "bun",
		packages: "external",
		metafile: true,
	});
	expect(result.success).toBe(true);
	const files = Object.keys(result.metafile?.inputs ?? {});
	expect(files).toContain("scripts/uks/pilot-a.ts");
	expect(files.filter((path) => !path.startsWith("scripts/"))).toEqual([]);
});

const renderedTest = test.skipIf(!Bun.which("kubectl"));
renderedTest("pilot A checks real rendered flag, credential and inventory drift", () => {
	const yaml = render();
	for (const [i, doc] of documents(yaml).entries()) {
		const changed = documents(yaml);
		changed[i] = { ...doc, apiVersion: "bogus/v1" };
		expect(() => inspectAddons(changed)).toThrow();
		if (doc.kind?.endsWith("Binding")) {
			const binding = doc as import("@kubernetes/client-node").V1RoleBinding;
			binding.roleRef.apiGroup = "rbac.authorization.k8s.io/v1";
			changed[i] = binding;
			expect(() => inspectAddons(changed)).toThrow();
		}
	}
	expect(inspectAddons(documents(yaml))).toEqual({ min: 2, max: 3 });
	for (const [from, to] of [
		["--nodes=2:3:workers", "--nodes=2:3:extra"],
		["--max-nodes-total=3", "--max-nodes-total=10"],
		["--scale-down-enabled=true", "--scale-down-enabled=false"],
		["upcloud-autoscaler", "wrong"],
		["ghcr.io/upcloudltd/autoscaler", "other"],
		["--v=4", "--nodes=2:10:other"],
		[fixture.cluster_id, "wrong"],
	] as const)
		expect(() => inspectAddons(documents(yaml.replace(from, to)))).toThrow();
	expect(() => inspectAddons(documents(`${yaml}\n---\nkind: Secret`))).toThrow();
});

renderedTest(
	"standalone CLI rejects arguments, isolates tools and cleans up even on failure",
	() => {
		const dir = mkdtempSync(join(tmpdir(), "pilot-a-test-".repeat(9)));
		const sentinel = "private-test";
		const run = (...args: string[]) =>
			spawnSync(cli, args, {
				cwd: dir,
				encoding: "utf8",
				env: {
					PATH: `${dir}:${process.env.PATH}`,
					TMPDIR: dir,
					HOME: dir,
					TF_VAR_name: sentinel,
					TF_CLI_ARGS_test: sentinel,
					TF_DATA_DIR: dir,
					UPCLOUD_TOKEN: sentinel,
					KUBECONFIG: sentinel,
				},
			});
		try {
			writeFileSync(join(dir, "input.auto.tfvars"), sentinel);
			writeFileSync(
				join(dir, "tofu"),
				`#!/bin/sh
set -eu
test -z "\${TF_DATA_DIR-}\${TF_VAR_name-}\${TF_CLI_ARGS_test-}\${UPCLOUD_TOKEN-}"
test "$KUBECONFIG" = /dev/null
test "$HOME" = "$PWD"
test "$TMPDIR" = .
test ! -f "$HOME/input.auto.tfvars"
case "$1" in
 fmt|validate) ;;
 init) test "$2 $3 $4" = "-backend=false -input=false -lockfile=readonly" ;;
 test) test "$2 $3" = "-json -verbose"
 cat <<'PLAN'
${JSON.stringify({ type: "test_plan", "@testrun": "pilot_a", test_plan: plan() })}
PLAN
 ;;
 *) exit 1 ;;
esac
`,
				{ mode: 0o700 },
			);
			const baseline = readdirSync(dir);
			const wrong = run(sentinel);
			expect(wrong.status).toBe(2);
			expect(wrong.stderr).not.toContain(sentinel);
			const ok = run();
			expect(ok.status).toBe(0);
			expect(JSON.parse(ok.stdout).stages).toEqual([
				{ workers: 2, placed: 2, waiting: 1 },
				{ workers: 3, placed: 3, waiting: 0 },
				{ workers: 2, placed: 0, waiting: 0 },
			]);
			expect(readdirSync(dir)).toEqual(baseline);
			writeFileSync(join(dir, "tofu"), "#!/bin/sh\nexit 1\n");
			const failed = run();
			expect(failed.status).toBe(1);
			expect(failed.stderr).toContain("fmt");
			expect(readdirSync(dir)).toEqual(baseline);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	},
	30000,
);
