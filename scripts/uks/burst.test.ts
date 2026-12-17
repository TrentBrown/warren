import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	KubernetesObject,
	V1Deployment,
	V1Pod,
	V1ResourceQuota,
} from "@kubernetes/client-node";
import { Snapshot } from "./admission.ts";
import { inspectApplication, resource } from "./application.ts";
import { inspectAutoscaler } from "./autoscaler.ts";
import { burstQuota, capacity } from "./burst-capacity.ts";
import { check, only } from "./check.ts";
import { named } from "./containers.ts";
import { fixture, renderExample, stageInputs } from "./render.ts";

const secret = "burst-do-not-echo";
function run(args: string[], plan: unknown = {}) {
	return raw(args, JSON.stringify(plan));
}
function raw(args: string[], input: string) {
	return Bun.spawnSync(
		[process.execPath, "--no-env-file", join(import.meta.dir, "burst.ts"), ...args],
		{
			stdin: Buffer.from(input),
			env: {
				PATH: process.env.PATH,
				HOME: "/nonexistent",
				KUBECONFIG: secret,
				UPCLOUD_TOKEN: secret,
				WARREN_K8S_MAX_PROJECT_CONCURRENCY: "1",
			},
		},
	);
}

test.skipIf(!Bun.which("kubectl"))(
	"only accepted pods drive the opt-in worker estimate",
	() => {
		const result = run([]);
		expect(result.exitCode, result.stderr.toString()).toBe(0);
		const mock = run(["--mock-plan"], { ...fixture, groups: { workers: { min: 2, max: 20 } } });
		expect(mock.exitCode, mock.stderr.toString()).toBe(0);
		expect(mock.stdout.toString()).toBe(result.stdout.toString());
		expect(result.stdout.toString()).not.toMatch(/burst-do-not-echo|synthetic-callback/);
		const report = JSON.parse(result.stdout.toString());
		expect(report.normal).toEqual([
			{ jobs: 10, admitted: 3, refused: 7 },
			{ jobs: 20, admitted: 3, refused: 17 },
		]);
		expect(report.boundaries).toEqual([
			{ presentWhenRefused: 20, reason: "project_concurrency_exceeded", delay: 30 },
			{ presentWhenRefused: 2, reason: "project_concurrency_exceeded", delay: 30 },
			{ presentWhenRefused: 25, reason: "cluster_pending_saturated", delay: 30 },
			{ presentWhenRefused: 50, reason: "queue_depth_exceeded", delay: 30 },
		]);
		expect(report.batches).toEqual(
			[
				[10, 0, 6, 5],
				[0, 10, 8, 10],
				[5, 5, 6, 8],
				[20, 0, 16, 10],
				[0, 20, 18, 20],
				[10, 10, 16, 15],
			].map(([ordinary = 0, heavy = 0, initialWait, peakWorkers]) => ({
				ordinary,
				heavy,
				admitted: ordinary + heavy,
				initialWait,
				peakWorkers,
				atCeilingWait: 0,
				idleTarget: 2,
			})),
		);
		expect(report.limited).toMatchObject({ admitted: 20, peakWorkers: 3, atCeilingWait: 14 });
	},
	20000,
);

test("bad arguments, real-looking plans and other ceilings fail without leaking inputs", () => {
	for (const result of [
		run([secret]),
		run(["--mock-plan", secret]),
		run(["--mock-plan"], secret),
		run(["--mock-plan"], fixture),
		run(["--mock-plan"], { ...fixture, groups: { workers: { min: 2, max: 3 } } }),
		run(["--mock-plan"], { ...fixture, groups: { workers: { min: 2, max: 20 } }, token: secret }),
	]) {
		expect(result.exitCode).toBe(1);
		expect(result.stdout.toString()).toBe("");
		expect(result.stderr.toString()).toContain("Burst rehearsal failed.");
		expect(result.stderr.toString()).not.toContain(secret);
	}
}, 20000);

test("raw mock input rejects duplicate members before normalization", () => {
	const valid = JSON.stringify({ ...fixture, groups: { workers: { min: 2, max: 20 } } });
	for (const input of [
		valid.replace('"groups"', `"groups":{"hidden":"${secret}"},"groups"`),
		valid.replace('"workers"', '"workers":{},"workers"'),
		valid.replace('"max"', '"m\\u0061x":3,"max"'),
	]) {
		const result = raw(["--mock-plan"], input);
		expect(result.exitCode).toBe(1);
		expect(result.stdout.toString()).toBe("");
		expect(result.stderr.toString()).toContain("duplicate or ambiguous");
		expect(result.stderr.toString()).not.toContain(secret);
	}
}, 20000);

test("worker counts cannot round into the allowed range", () => {
	const valid = JSON.stringify({ ...fixture, groups: { workers: { min: 2, max: 20 } } });
	for (const input of [
		valid.replace('"max":20', '"max":20.000000000000001'),
		valid.replace('"min":2', '"min":1.99999999999999999'),
		valid.replace('"max":20', '"max":2e1'),
	]) {
		const result = raw(["--mock-plan"], input);
		expect(result.exitCode).toBe(1);
		expect(result.stdout.toString()).toBe("");
		expect(result.stderr.toString()).toContain("integer worker counts");
	}
}, 20000);

test("offline staging rejects extra component references", () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "warren-burst-")));
	try {
		stageInputs(join(import.meta.dir, "../../deploy/k8s"), root, "burst");
		const path = join(root, "overlays/upcloud-burst-rehearsal/kustomization.yaml");
		writeFileSync(
			path,
			readFileSync(path, "utf8").replace("../../components/upcloud-burst", "../upcloud"),
		);
		expect(() => renderExample(fixture, root, "burst")).toThrow("unexpected Kustomize reference");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

describe.skipIf(!Bun.which("kubectl"))("burst policy", () => {
	const plan = { ...fixture, groups: { workers: { min: 2, max: 20 } } };
	let docs: KubernetesObject[], addons: KubernetesObject[], pod: V1Pod;
	beforeAll(async () => {
		({ application: docs, addons } = renderExample(plan, undefined, "burst"));
		const api = new Snapshot(inspectApplication(docs, "burst"), 4096);
		await api.attempt("check");
		pod = only(api.pods, "pod");
	});
	test("profile choices are explicit and not interchangeable", () => {
		expect(() => inspectApplication(docs)).toThrow();
		expect(() => inspectApplication(renderExample(fixture).application, "burst")).toThrow();
		for (const key of [
			"WARREN_K8S_MEMORY_REQUEST_MIB",
			"WARREN_K8S_MEMORY_LIMIT_MIB",
			"WARREN_K8S_MAX_PROJECT_CONCURRENCY",
			"WARREN_K8S_MAX_PENDING_PODS",
		]) {
			const changed = structuredClone(docs);
			const dep = resource<V1Deployment>(changed, "Deployment", "warren", "warren");
			named(named(dep.spec?.template.spec?.containers, "warren").env, key).value = "1";
			expect(() => inspectApplication(changed, "burst")).toThrow();
		}
		expect(inspectAutoscaler(addons, 20)).toEqual({ min: 2, max: 20 });
		for (const key of [
			"--nodes=2:20:workers",
			"--max-nodes-total=20",
			"--scale-down-enabled=true",
		]) {
			const changed = JSON.parse(JSON.stringify(addons).replace(key, `${key}0`));
			expect(() => inspectAutoscaler(changed, 20)).toThrow();
		}
	});
	test.each(["containers", "initContainers"] as const)(
		"invalid %s reservations fail the estimate",
		(kind) => {
			for (const key of ["memory", "cpu", "ephemeral-storage"]) {
				for (const field of ["requests", "limits"] as const) {
					const changed = structuredClone(pod);
					const amounts = only(changed.spec?.[kind] ?? [], "container").resources?.[field];
					check(amounts, "amounts");
					if (field === "requests") delete amounts[key];
					else amounts[key] = "1";
					expect(() => capacity([changed], burstQuota(docs), plan.groups.workers)).toThrow(
						"resource",
					);
				}
			}
		},
	);
	test("quota rejection at the API is independent of the Warren snapshot", () => {
		const quota = burstQuota(docs);
		for (const key of Object.keys(quota)) {
			expect(() => capacity([pod], { ...quota, [key]: 0 }, plan.groups.workers)).toThrow("quota");
		}
		for (const key of ["pods", "requests.cpu", "requests.memory", "limits.cpu", "limits.memory"]) {
			const changed = structuredClone(docs);
			const hard = resource<V1ResourceQuota>(
				changed,
				"ResourceQuota",
				"warren-runs-quota",
				"warren-runs",
			).spec?.hard;
			check(hard, "quota");
			hard[key] = "1";
			expect(() => burstQuota(changed)).toThrow("quota");
		}
	});
});
