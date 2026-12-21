// A disposable physical interlock. Serialize the authority check with every
// file effect against concurrent journal transitions, including watchdog fences.

import { Database } from "bun:sqlite";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { scope } from "../../../../src/runtime/remote/profile.ts";
import { type Entry, live } from "./journal.ts";

type Call = {
	action: string;
	generation: string;
	prior: string;
	installation: string;
	deadline: number;
	challenge: string;
};

import { assert, authorized, type Physical, registered, rollback } from "./fixture-site.ts";

type Record = { value: string };
function transition(state: Physical, action: string, phase: Entry["phase"]) {
	assert(!state.isolated);
	if (action === "watch") return;
	if (action === "release") {
		assert(phase === "bound" && state.published && state.held);
		state.held = false;
		state.released = true;
		return;
	}
	assert(phase === "working" && !state.released);
	if (action === "withdraw") return;
	if (action === "hold") {
		assert(!state.held);
		state.held = true;
		return;
	}
	assert(state.held);
	if (action === "retire") {
		assert(!state.retired);
		state.retired = true;
		state.local = "stopped";
		return;
	}
	assert(state.retired);
	if (action === "install") {
		assert(!state.installed);
		state.installed = true;
		state.local = "running";
	} else if (action === "publish") {
		assert(state.installed && !state.published);
		state.published = true;
	}
}
export function effect(
	file: string,
	req: Call,
	data: { phase?: unknown; primary?: unknown } | null,
	apply: () => unknown,
) {
	using db = new Database(file, { readwrite: true, create: false });
	db.run("PRAGMA busy_timeout=1000");
	return db
		.transaction(() => {
			const row: Entry = JSON.parse(
				db.query<Record, []>("SELECT value FROM custody WHERE id=1").get()?.value ?? "",
			);
			const now = Date.now();
			assert(
				req.generation === row.generation && req.installation === row.pins.identity.installation,
			);
			assert(now < req.deadline && live(row));
			if (req.action !== "isolate") assert(now >= row.high && now < row.until);
			if (req.action === "watch" && row.phase !== data?.phase) return "changed";
			assert(req.prior === scope(row.pins.previous));
			db.run("CREATE TABLE IF NOT EXISTS site(id INTEGER PRIMARY KEY,value TEXT)");
			db.run("CREATE TABLE IF NOT EXISTS calls(challenge TEXT PRIMARY KEY)");
			db.run("INSERT INTO calls VALUES(?)", [req.challenge]);
			const state = physical(db, row);
			if (req.action === "install") assert(data?.primary);
			const result = perform(dirname(file), row, state, req.action, data?.primary, apply);
			db.run("INSERT OR REPLACE INTO site VALUES(1,?)", [JSON.stringify(state)]);
			return result;
		})
		.immediate();
}
function physical(db: Database, row: Entry): Physical {
	const stored = db.query<Record, []>("SELECT value FROM site").get();
	const state: Physical = stored
		? JSON.parse(stored.value)
		: { generation: row.generation, local: "running" };
	assert(state.generation === row.generation);
	return state;
}
function perform(
	root: string,
	row: Entry,
	state: Physical,
	action: string,
	primary: unknown,
	apply: () => unknown,
) {
	if (action === "isolate") {
		assert(row.phase === "isolating" && !state.isolated);
		registered(root, row, state);
		rmSync(join(root, "evidence"), { force: true });
		const localSafe = rollback(root, state);
		return { isolated: true, withdrawn: true, localSafe: localSafe && apply() === true };
	}
	const clock = authorized(root, row, state, action === "install" ? primary : undefined);
	if (action === "watch") state.nextCheck = clock + 1000;
	transition(state, action, row.phase);
	return apply();
}

export function transport<T>(root: string, id: string, send: () => T) {
	using db = new Database(join(root, "recovery.db"), { readwrite: true, create: false });
	db.run("PRAGMA busy_timeout=1000");
	return db
		.transaction(() => {
			const row: Entry = JSON.parse(
				db.query<Record, []>("SELECT value FROM custody WHERE id=1").get()?.value ?? "",
			);
			const state = physical(db, row);
			assert(state.installed && state.binding === id);
			authorized(root, row, state);
			return send();
		})
		.immediate();
}
export function guardFixture(file: string, id: string) {
	using db = new Database(file, { readwrite: true, create: false });
	db.run("PRAGMA busy_timeout=1000");
	db.transaction(() => {
		const row: Entry = JSON.parse(
			db.query<Record, []>("SELECT value FROM custody WHERE id=1").get()?.value ?? "",
		);
		if (row.generation !== id || !db.query("SELECT 1 FROM sqlite_master WHERE name='site'").get())
			return;
		const state = physical(db, row);
		if (state.isolated || state.fenced) return;
		try {
			registered(dirname(file), row, state);
		} catch {
			return;
		}
		try {
			authorized(dirname(file), row, state);
			return;
		} catch {
			state.fenced = true;
			db.run("UPDATE site SET value=?", [JSON.stringify(state)]);
			rmSync(join(dirname(file), "evidence"), { force: true });
		}
	}).immediate();
}
