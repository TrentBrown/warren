import { Database } from "bun:sqlite";
import { closeSync, constants, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { inputJson, type RelayLink } from "../../../../src/runtime/remote/profile.ts";
import { approval } from "../recovery-proof.ts";

const instant = z.int().positive().max(8639999999999999);
const owner = z.strictObject({
	pid: z.int().positive(),
	start: z.string().regex(/^\d+$/),
	boot: z.uuid(),
});
const schema = z
	.strictObject({
		pins: approval,
		generation: z.uuid(),
		until: instant,
		high: instant,
		phase: z.enum(["armed", "working", "active", "draining", "stopped", "uncertain"]),
		owner: owner.nullable(),
	})
	.refine(
		(x) => x.until <= x.pins.previous.expiresAt && (x.phase === "working") === (x.owner !== null),
	);
export type Entry = z.infer<typeof schema>;

function processIdentity(pid: number) {
	const fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1)?.split(" ");
	if (!fields?.[19] || fields[0] === "Z") throw new Error("Owner unavailable");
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
function open(root: string, create = false) {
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
export class Journal {
	private readonly db: Database;
	constructor(root: string) {
		this.db = open(root);
	}
	[Symbol.dispose]() {
		this.db.close();
	}
	private change<T>(fn: (row: Entry) => T) {
		return this.db
			.transaction(() => {
				const obj = this.db
					.query<{ value: string }, []>("SELECT value FROM custody WHERE id=1")
					.get();
				if (!obj) throw new Error("Missing authority");
				const row = schema.parse(JSON.parse(obj.value));
				const result = fn(row);
				this.db.run("UPDATE custody SET value=? WHERE id=1", [JSON.stringify(schema.parse(row))]);
				return result;
			})
			.immediate();
	}
	read() {
		return this.change((row) => row);
	}
	claim() {
		return this.change((row) => {
			if (row.phase !== "armed") return null;
			row.phase = "working";
			row.until = Math.min(row.until, Date.now() + 60000);
			row.owner = processIdentity(process.pid);
			return row;
		});
	}
	// Compare and persist the high water even on a refusal. A failed tick
	// poisons this generation before any external drain is attempted.
	tick(id: string, phase: Entry["phase"], deadline?: number, next?: RelayLink) {
		const result = this.change((row) => {
			if (row.generation !== id || row.phase !== phase) return null;
			const now = Date.now();
			row.until = Math.min(row.until, deadline ?? row.until);
			if (now < row.high || now >= row.until || !live(row)) {
				row.phase = "draining";
				row.owner = null;
				return null;
			}
			row.high = now;
			if (next) {
				row.pins.previous = next;
				row.phase = "active";
				row.owner = null;
			}
			return row;
		});
		if (!result) throw new Error("Recovery fenced");
		return result;
	}
	fence(id: string) {
		return this.change((row) => {
			if (row.generation !== id || row.phase === "stopped" || row.phase === "uncertain")
				return null;
			row.owner = null;
			row.phase = "draining";
			return row;
		});
	}
	settled(id: string, confirmed: boolean) {
		return this.change((row) => {
			if (row.generation !== id) return false;
			if (row.phase === "draining") row.phase = confirmed ? "stopped" : "uncertain";
			return row.phase === "stopped";
		});
	}
}
