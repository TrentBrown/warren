import { expect, test } from "bun:test";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkAddonInputs, fixture, readPlan } from "./render.ts";

const sentinel = "secret-must-never-appear";
function cli(args: string[] = [], input = "", path = process.env.PATH) {
	return Bun.spawnSync(
		[process.execPath, "--no-env-file", join(import.meta.dir, "rehearse.ts"), ...args],
		{
			env: {
				PATH: path,
				KUBECONFIG: sentinel,
				UPCLOUD_TOKEN: sentinel,
				WARREN_API_TOKEN: sentinel,
				HOME: "/nonexistent",
			},
			stdin: Buffer.from(input),
		},
	);
}

test("only the exact parsed mock output is accepted", () => {
	expect(readPlan(JSON.stringify(fixture))).toEqual(fixture);
	for (const plan of [
		null,
		{},
		[fixture],
		{ ...fixture, cluster_id: "another" },
		{ ...fixture, token: sentinel },
		{ ...fixture, groups: { ...fixture.groups, b: { min: 2, max: 10 } } },
		...[
			{ min: 2, max: 3 },
			{ min: "2", max: 10 },
			{ min: 2, max: 10, initial: 2 },
		].map((workers) => ({ ...fixture, groups: { workers } })),
	]) {
		expect(() => readPlan(JSON.stringify(plan))).toThrow();
	}
});

test("pilot add-ons accept only the synthetic 2–3 worker group and cluster", () => {
	const pilot = { ...fixture, groups: { workers: { min: 2, max: 3 } } };
	expect(readPlan(JSON.stringify(pilot), 3)).toEqual(pilot);
	for (const plan of [
		fixture,
		{ ...pilot, cluster_id: "another" },
		{ ...pilot, groups: { ...pilot.groups, burst: { min: 1, max: 3 } } },
	]) {
		expect(() => readPlan(JSON.stringify(plan), 3)).toThrow();
	}
});

test("the offline preview refuses a missing kubectl before mock plans", () => {
	const dir = mkdtempSync(join(tmpdir(), "uks-path-"));
	try {
		for (const tool of ["dirname", "mktemp", "rm"]) {
			const path = Bun.which(tool);
			if (!path) throw Error(`Missing ${tool}`);
			symlinkSync(path, join(dir, tool));
		}
		const result = Bun.spawnSync(
			["/bin/bash", join(import.meta.dir, "../../deploy/upcloud/check-uks.sh")],
			{ env: { PATH: dir } },
		);
		expect(result.exitCode).toBe(127);
		expect(result.stderr.toString()).toContain("kubectl");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("bad JSON, live data, unexpected options and missing tools fail privately", () => {
	for (const result of [
		cli(["--mock-plan"], sentinel),
		cli(["--mock-plan"], JSON.stringify({ ...fixture, token: sentinel })),
		cli(["--mock-plan", sentinel]),
		cli([sentinel]),
		cli([], "", "/nonexistent"),
	]) {
		expect(result.exitCode).toBe(1);
		expect(result.stdout.toString()).toBe("");
		expect(result.stderr.toString()).toContain("UKS rehearsal failed");
		expect(result.stderr.toString()).not.toContain(sentinel);
	}
}, 20000);

test("nested remote resources and unreviewed fields fail before starting kubectl", () => {
	const dir = mkdtempSync(join(tmpdir(), "warren-nested-"));
	try {
		const marker = join(dir, "called");
		writeFileSync(join(dir, "kubectl"), '#!/bin/sh\ntouch "$(dirname "$0")/called"\nexit 1\n', {
			mode: 0o700,
		});
		const root = join(realpathSync(dir), "root");
		cpSync(join(import.meta.dir, "../../deploy/k8s/base"), join(root, "base"), { recursive: true });
		const pg = join(root, "components/postgres");
		mkdirSync(pg, { recursive: true });
		for (const extra of [
			"resources: [https://example.invalid/repo]",
			"resources: []\nopenapi: {path: https://example.invalid/schema}",
		]) {
			writeFileSync(
				join(pg, "kustomization.yaml"),
				`apiVersion: kustomize.config.k8s.io/v1alpha1\nkind: Component\n${extra}\n`,
			);
			const result = Bun.spawnSync(
				[
					process.execPath,
					"--no-env-file",
					"-e",
					'import {renderExample,fixture} from "./render.ts"; renderExample(fixture,process.env.ROOT)',
				],
				{
					cwd: import.meta.dir,
					env: { ROOT: root, PATH: `${dir}:${process.env.PATH}` },
				},
			);
			expect(result.exitCode).toBe(1);
			expect(result.stderr.toString()).toMatch(/unexpected Kustomize reference|Unrecognized key/);
			expect(existsSync(marker)).toBe(false);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test.skipIf(!Bun.which("kubectl"))(
	"both entry modes use only local kustomize with a clean environment",
	() => {
		const dir = mkdtempSync(join(tmpdir(), "warren-client-"));
		try {
			writeFileSync(
				join(dir, "kubectl"),
				`#!/bin/sh
set -eu
test "$#" = 2
test "$1" = kustomize
test "$KUBECONFIG" = /dev/null
test -z "\${WARREN_API_TOKEN:-}\${UPCLOUD_TOKEN:-}"
exec "${Bun.which("kubectl")}" "$@"
`,
				{ mode: 0o700 },
			);
			const path = `${dir}:${process.env.PATH}`;
			const out = cli([], "", path);
			expect(out.exitCode, out.stderr.toString()).toBe(0);
			expect(out.stderr.toString()).toBe("");
			expect(out.stdout.toString()).not.toMatch(
				/apiVersion|secret-must-never-appear|synthetic-callback/,
			);
			expect(JSON.parse(out.stdout.toString()).mode).toContain("Offline simulation");
			const plan = cli(["--mock-plan"], JSON.stringify(fixture), path);
			expect(plan.exitCode, plan.stderr.toString()).toBe(0);
			expect(plan.stdout.toString()).toBe(out.stdout.toString());
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	},
	20000,
);

test("add-on references cannot follow links to local operator files", () => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "warren-addons-")));
	try {
		const target = join(dir, "private");
		writeFileSync(target, sentinel);
		const inputs = ["autoscaler-rbac.yaml", "cluster-autoscaler.yaml"].map((name) =>
			join(dir, name),
		);
		for (const file of inputs) writeFileSync(file, "{}");
		checkAddonInputs(dir);
		for (const file of inputs) {
			rmSync(file);
			symlinkSync(target, file);
			expect(() => checkAddonInputs(dir)).toThrow("unexpected link");
			rmSync(file);
			writeFileSync(file, "{}");
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
