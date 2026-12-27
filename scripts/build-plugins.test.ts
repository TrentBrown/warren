import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { diffPlan, listFiles, ownedDirectories, planPlugins, writePlan } from "./build-plugins.ts";

const roots: string[] = [];

function fixture(): string {
	const root = mkdtempSync(join(tmpdir(), "build-plugins-"));
	roots.push(root);
	const files: Record<string, string> = {
		"plugin-src/catalogs/claude/marketplace.json": '{"name":"warren"}\n',
		"plugin-src/catalogs/codex/marketplace.json": '{"name":"warren"}\n',
		"plugin-src/plugins/warren-coordinator/claude/.claude-plugin/plugin.json": '{"name":"c"}\n',
		"plugin-src/plugins/warren-coordinator/codex/.codex-plugin/plugin.json": '{"name":"x"}\n',
		"plugin-src/plugins/warren-coordinator/shared/README.md": "# readme\n",
		"plugin-src/plugins/warren-coordinator/shared/skills/coordinator/SKILL.md": "skill\n",
		"plugin-src/plugins/warren-coordinator/shared/skills/coordinator/scripts/dispatch.sh":
			"#!/bin/sh\n",
	};
	for (const [rel, text] of Object.entries(files)) {
		const abs = join(root, rel);
		mkdirSync(dirname(abs), { recursive: true });
		writeFileSync(abs, text);
	}
	chmodSync(
		join(
			root,
			"plugin-src/plugins/warren-coordinator/shared/skills/coordinator/scripts/dispatch.sh",
		),
		0o755,
	);
	return root;
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("planPlugins", () => {
	test("maps catalogs and each harness's manifest plus the shared tree", () => {
		const plan = planPlugins(fixture());
		expect([...plan.keys()].sort()).toEqual([
			".agents/plugins/marketplace.json",
			".claude-plugin/marketplace.json",
			"plugins/claude/warren-coordinator/.claude-plugin/plugin.json",
			"plugins/claude/warren-coordinator/README.md",
			"plugins/claude/warren-coordinator/skills/coordinator/SKILL.md",
			"plugins/claude/warren-coordinator/skills/coordinator/scripts/dispatch.sh",
			"plugins/codex/warren-coordinator/.codex-plugin/plugin.json",
			"plugins/codex/warren-coordinator/README.md",
			"plugins/codex/warren-coordinator/skills/coordinator/SKILL.md",
			"plugins/codex/warren-coordinator/skills/coordinator/scripts/dispatch.sh",
		]);
		expect(
			plan.get("plugins/codex/warren-coordinator/skills/coordinator/scripts/dispatch.sh")
				?.executable,
		).toBe(true);
		expect(plan.get("plugins/codex/warren-coordinator/README.md")?.executable).toBe(false);
	});

	test("regenerates the same wire values for the shared skill and both harnesses", () => {
		const root = fixture();
		const path = "skills/coordinator/scripts";
		const source = `plugin-src/plugins/warren-coordinator/shared/${path}`;
		writeFileSync(join(root, source, "operator-reads.mjs"), "");
		writeFileSync(join(root, source, "wire.mjs"), "stale");
		const plan = planPlugins(root);
		const wire = plan.get(`${source}/wire.mjs`)?.content.toString();
		expect(wire).toContain("RUN_FAILURE_REASONS");
		for (const dir of ownedDirectories()) {
			expect(plan.get(`${dir}/${path}/wire.mjs`)?.content.toString()).toBe(wire);
		}
	});
	test("refuses a plugin without a harness manifest directory", () => {
		const root = fixture();
		rmSync(join(root, "plugin-src/plugins/warren-coordinator/codex"), { recursive: true });
		expect(() => planPlugins(root)).toThrow(/needs a codex manifest/);
	});

	test("refuses a file that both a harness tree and the shared tree provide", () => {
		const root = fixture();
		writeFileSync(join(root, "plugin-src/plugins/warren-coordinator/claude/README.md"), "x\n");
		expect(() => planPlugins(root)).toThrow(/comes from both claude\/ and shared\//);
	});
});

describe("diffPlan", () => {
	test("reports nothing after writePlan", () => {
		const root = fixture();
		const plan = planPlugins(root);
		writePlan(plan, root);
		expect(diffPlan(plan, root)).toEqual([]);
	});

	test("reports missing, differing, extra and mode drift", () => {
		const root = fixture();
		const plan = planPlugins(root);
		writePlan(plan, root);
		rmSync(join(root, ".claude-plugin/marketplace.json"));
		writeFileSync(join(root, "plugins/codex/warren-coordinator/README.md"), "edited\n");
		writeFileSync(join(root, "plugins/claude/warren-coordinator/stray.txt"), "x\n");
		chmodSync(
			join(root, "plugins/claude/warren-coordinator/skills/coordinator/scripts/dispatch.sh"),
			0o644,
		);
		expect(diffPlan(plan, root)).toEqual([
			".claude-plugin/marketplace.json: missing",
			"plugins/claude/warren-coordinator/skills/coordinator/scripts/dispatch.sh: executable bit differs",
			"plugins/codex/warren-coordinator/README.md: content differs",
			"plugins/claude/warren-coordinator/stray.txt: not generated from plugin-src/",
		]);
	});

	test("writePlan removes a stale generated file", () => {
		const root = fixture();
		const plan = planPlugins(root);
		writePlan(plan, root);
		writeFileSync(join(root, "plugins/claude/warren-coordinator/stray.txt"), "x\n");
		writePlan(plan, root);
		expect(listFiles(join(root, "plugins/claude/warren-coordinator"))).not.toContain("stray.txt");
	});
});

describe("the committed marketplace tree", () => {
	test("matches plugin-src/ (run `bun run gen:plugins` after editing the source)", () => {
		expect(diffPlan(planPlugins())).toEqual([]);
	});

	test("owns one directory per harness and plugin", () => {
		expect(ownedDirectories()).toEqual([
			"plugins/claude/warren-coordinator",
			"plugins/codex/warren-coordinator",
		]);
	});
});
