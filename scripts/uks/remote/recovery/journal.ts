import type { Database } from "bun:sqlite";
import type { RelayLink } from "../../../../src/runtime/remote/profile.ts";
import { type Entry, live, open, processIdentity, schema } from "./custody.ts";

export { arm, type Entry, live, privatePath } from "./custody.ts";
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
			if (row.phase === "working" || row.phase === "bound") return "busy" as const;
			if (row.phase !== "armed") return { stop: row.generation };
			row.phase = "working";
			const now = Date.now();
			if (now < row.high || now >= row.until) {
				row.phase = "draining";
				return { stop: row.generation };
			}
			row.high = now;
			row.until = Math.min(row.until, now + 60000);
			row.owner = processIdentity(process.pid);
			return row;
		});
	}
	// A watch follows forward transitions inside the same generation.
	tick(
		id: string,
		phase: "working" | "bound" | "active" | "watch",
		deadline?: number,
		next?: RelayLink,
		observed = 0,
	) {
		const result = this.change((row) => {
			if (row.generation !== id || !watchable(row) || (phase !== "watch" && row.phase !== phase))
				return null;
			const now = Date.now();
			row.until = Math.min(row.until, deadline ?? row.until);
			if (now < Math.max(row.high, observed) || now >= row.until || !live(row)) {
				row.phase = "draining";
				row.owner = null;
				return null;
			}
			row.high = now;
			if (phase === "working" && next) {
				row.pins.previous = next;
				row.phase = "bound";
			} else if (phase === "bound") {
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
			if (row.phase === "isolating") {
				const now = Date.now();
				if (!live(row) || !row.drainAt || now < row.drainAt || now >= row.drainAt + 8000) {
					row.owner = null;
					row.phase = "uncertain";
					row.drainAt = null;
				}
				return null;
			}
			row.owner = processIdentity(process.pid);
			row.phase = "isolating";
			row.drainAt = Date.now();
			return row;
		});
	}
	settled(id: string, confirmed: boolean) {
		return this.change((row) => {
			if (row.generation !== id) return false;
			if (row.phase === "isolating") {
				const now = Date.now();
				row.phase =
					confirmed && row.drainAt && now >= row.drainAt && now < row.drainAt + 8000
						? "stopped"
						: "uncertain";
				row.owner = null;
				row.drainAt = null;
			}
			return row.phase === "stopped";
		});
	}
}
function watchable(row: Entry) {
	return ["armed", "working", "bound", "active"].includes(row.phase);
}
