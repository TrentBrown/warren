import {
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { check } from "../check.ts";
import { renderPilot } from "../render.ts";
import { type Profile, profile, variables } from "./profile.ts";

const checkout = realpathSync(join(import.meta.dir, "../../.."));

function privateDirectory(dir: string) {
	const stat = lstatSync(dir);
	check(
		stat.isDirectory() &&
			realpathSync(dir) === dir &&
			stat.uid === process.getuid?.() &&
			(stat.mode & 0o7777) === 0o700,
		"private directory",
	);
}

function external(path: string) {
	const full = resolve(path);
	check(path === full, "canonical absolute path");
	check(full !== checkout && !full.startsWith(checkout + sep), "outside checkout");
	return full;
}

function read(path: string) {
	const stat = lstatSync(path);
	check(
		stat.isFile() &&
			stat.nlink === 1 &&
			stat.uid === process.getuid?.() &&
			(stat.mode & 0o7777) === 0o600 &&
			stat.size > 0 &&
			stat.size <= 65536 &&
			realpathSync(path) === path,
		"private file",
	);
	return readFileSync(path, "utf8");
}

export function readProfile(path: string, destination: string) {
	const full = external(path);
	check(!full.startsWith(external(destination) + sep), "independent profile");
	privateDirectory(dirname(full));
	return profile.parse(JSON.parse(read(full)));
}

function expected(p: Profile) {
	return {
		"operator.json": `${JSON.stringify(p, null, 2)}\n`,
		"terraform.tfvars.json": `${JSON.stringify(variables(p), null, 2)}\n`,
		"kustomization.yaml": renderPilot(p),
	};
}

export function prepare(p: Profile, destination: string) {
	const dir = external(destination);
	privateDirectory(dirname(dir));
	const contents = expected(p);
	// Exclusive directory creation must succeed before cleanup can own it.
	mkdirSync(dir, { mode: 0o700 });
	try {
		for (const [file, value] of Object.entries(contents))
			writeFileSync(join(dir, file), value, { mode: 0o600, flag: "wx" });
		verifyContents(dir, contents);
	} catch (error) {
		rmSync(dir, { recursive: true, force: true });
		throw error;
	}
}

function verifyContents(dir: string, contents: ReturnType<typeof expected>) {
	privateDirectory(dir);
	check(readdirSync(dir).length === Object.keys(contents).length, "unexpected kit entry");
	for (const [name, content] of Object.entries(contents)) {
		check(read(join(dir, name)) === content, "pilot kit drift");
	}
}

export function verifyKit(p: Profile, destination: string) {
	const dir = external(destination);
	verifyContents(dir, expected(p));
}

// Read the same files as the live helpers. Only the two read-only probes
// need actual values. Never send the other four to a subprocess or service.
export function credentials(path: string) {
	const dir = external(path);
	privateDirectory(dir);
	function required(name: string) {
		const raw = read(join(dir, name));
		const value = raw.replace(/\r?\n$/, "");
		check(value.trim().length > 0 && !/[\r\n\0]/.test(value), "credential format");
		if (name !== "postgres-password") check(!/\s/.test(value), "token format");
		return value;
	}
	for (const name of ["warren-api-token", "postgres-password", "repo-pat", "claude-oauth-token"])
		required(name);
	return { upcloud: required("upcloud-token"), registry: required("ghcr-pat") };
}
