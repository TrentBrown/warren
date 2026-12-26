/**
 * Package checks of the coordinator plugin's guard (warren#32): both
 * marketplace catalogs and harness manifests parse and agree, each catalog
 * entry resolves to its generated plugin directory, and the skill's front
 * matter and helper scripts are in place.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const PLUGIN = "warren-coordinator";
const SKILL_NAME = "coordinator";

/** The skill's source directory under `plugin-src/`. */
export const SOURCE_SKILL = `plugin-src/plugins/${PLUGIN}/shared/skills/${SKILL_NAME}`;

function readJson(root: string, file: string, problems: string[]): Record<string, unknown> | null {
	const abs = join(root, file);
	if (!existsSync(abs)) {
		problems.push(`${file}: missing`);
		return null;
	}
	try {
		return JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>;
	} catch (err) {
		problems.push(`${file}: not JSON (${(err as Error).message})`);
		return null;
	}
}

interface CatalogEntry {
	readonly name?: unknown;
	readonly source?: unknown;
	readonly description?: unknown;
}

function catalogEntry(catalog: Record<string, unknown> | null): CatalogEntry | null {
	const plugins = catalog?.plugins;
	if (!Array.isArray(plugins)) return null;
	return (plugins as CatalogEntry[]).find((p) => p.name === PLUGIN) ?? null;
}

function sourcePath(entry: CatalogEntry): string | null {
	if (typeof entry.source === "string") return entry.source;
	const nested = entry.source as { path?: unknown } | undefined;
	return typeof nested?.path === "string" ? nested.path : null;
}

const HARNESS_PACKAGES = [
	{ catalog: ".claude-plugin/marketplace.json", manifest: ".claude-plugin/plugin.json" },
	{ catalog: ".agents/plugins/marketplace.json", manifest: ".codex-plugin/plugin.json" },
] as const;

function checkHarnessPackage(
	root: string,
	pkg: (typeof HARNESS_PACKAGES)[number],
	problems: string[],
): Record<string, unknown> | null {
	const catalog = readJson(root, pkg.catalog, problems);
	if (catalog !== null && catalog.name !== "warren") {
		problems.push(`${pkg.catalog}: marketplace name is not "warren"`);
	}
	const entry = catalogEntry(catalog);
	const dir = entry === null ? null : sourcePath(entry);
	if (dir === null) {
		if (catalog !== null) problems.push(`${pkg.catalog}: no ${PLUGIN} entry with a source path`);
		return null;
	}
	const manifest = readJson(root, join(dir, pkg.manifest), problems);
	if (manifest === null) return null;
	if (manifest.skills !== "./skills/")
		problems.push(`${dir}/${pkg.manifest}: skills is not "./skills/"`);
	if (typeof entry?.description === "string" && entry.description !== manifest.description) {
		problems.push(`${pkg.catalog}: description differs from ${dir}/${pkg.manifest}`);
	}
	checkSkill(root, join(dir, "skills", SKILL_NAME), problems);
	return manifest;
}

function checkSkill(root: string, dir: string, problems: string[]): void {
	const file = join(dir, "SKILL.md");
	if (!existsSync(join(root, file))) {
		problems.push(`${file}: missing`);
		return;
	}
	const front = readFileSync(join(root, file), "utf8").match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";
	if (!/^name: coordinator$/m.test(front))
		problems.push(`${file}: front matter name is not coordinator`);
	if (!/^description: \S.{40,}$/m.test(front))
		problems.push(`${file}: front matter description missing`);
	for (const script of ["dispatch.sh", "wait-workflow.sh", "recover.mjs"]) {
		const abs = join(root, dir, "scripts", script);
		if (!existsSync(abs) || (statSync(abs).mode & 0o111) === 0) {
			problems.push(`${dir}/scripts/${script}: missing or not executable`);
		}
	}
}

/** Problems with the catalogs, manifests and skill of both harness packages. */
export function checkPackages(root: string): string[] {
	const problems: string[] = [];
	checkSkill(root, SOURCE_SKILL.replace(/\/SKILL\.md$/, ""), problems);
	const manifests = HARNESS_PACKAGES.map((pkg) => checkHarnessPackage(root, pkg, problems));
	const [claude, codex] = manifests;
	if (claude && codex) {
		for (const field of ["name", "version", "description"] as const) {
			if (claude[field] !== codex[field]) problems.push(`manifests disagree on ${field}`);
		}
		if (claude.name !== PLUGIN) problems.push(`manifest name is not ${PLUGIN}`);
	}
	return problems;
}
