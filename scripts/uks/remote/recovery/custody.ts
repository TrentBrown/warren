import { Database } from "bun:sqlite";
import { closeSync, constants, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { inputJson } from "../../../../src/runtime/remote/profile.ts";
import { approval } from "../recovery-proof.ts";

export const SUPERVISION_MS = 1000;
const instant = z.int().positive().max(8639999999999999);
const owner = z.strictObject({
	pid: z.int().positive(),
	start: z.string().regex(/^\d+$/),
	boot: z.uuid(),
});
export const schema = z
	.strictObject({
		pins: approval,
		generation: z.uuid(),
		until: instant,
		high: instant,
		drainAt: instant.nullable(),
		phase: z.enum([
			"armed",
			"working",
			"bound",
			"active",
			"draining",
			"isolating",
			"stopped",
			"uncertain",
		]),
		owner: owner.nullable(),
	})
	.refine(
		(x) =>
			x.until <= x.pins.previous.expiresAt &&
			(x.phase === "isolating") === (x.drainAt !== null) &&
			["working", "bound", "isolating"].includes(x.phase) === (x.owner !== null),
	);
export type Entry = z.infer<typeof schema>;

export function processIdentity(pid: number) {
	const fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1)?.split(" ");
	if (!fields?.[19] || !["R", "S", "D"].includes(fields[0] ?? ""))
		throw new Error("Owner unavailable");
	return {
		pid,
		start: fields[19],
		boot: readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(),
	};
}
export function live(entry: Entry) {
	if (!entry.owner) return true;
	try {
		const current = processIdentity(entry.owner.pid);
		return current.boot === entry.owner.boot && current.start === entry.owner.start;
	} catch {
		return false;
	}
}

export function privatePath(path: string, directory = false) {
	const file = lstatSync(path);
	if (
		realpathSync(path) !== path ||
		file.uid !== process.getuid?.() ||
		(file.mode & 0o077) !== 0 ||
		(directory ? !file.isDirectory() : !file.isFile() || file.nlink !== 1)
	)
		throw new Error("Unsafe recovery state");
}
export function open(root: string, create = false) {
	privatePath(root, true);
	const path = join(root, "recovery.db");
	if (create)
		closeSync(openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600));
	privatePath(path);
	const db = new Database(path, { readwrite: true, create: false });
	db.run("PRAGMA busy_timeout=1000");
	db.run("PRAGMA synchronous=FULL");
	return db;
}
export function arm(root: string, input: string) {
	const pins = approval.parse(inputJson(input));
	const high = Date.now();
	if (pins.previous.expiresAt <= high) throw new Error("Approval expired");
	const entry = schema.parse({
		pins,
		drainAt: null,
		high,
		until: pins.previous.expiresAt,
		phase: "armed",
		owner: null,
		generation: crypto.randomUUID(),
	});
	using db = open(root, true);
	db.transaction(() => {
		db.run("CREATE TABLE custody (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL)");
		db.run("INSERT INTO custody VALUES(1,?)", [JSON.stringify(entry)]);
	}).immediate();
}
