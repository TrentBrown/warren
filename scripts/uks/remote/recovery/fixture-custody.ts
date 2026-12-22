// A disposable physical interlock. Serialize the authority check with every
// file effect against concurrent journal transitions, including watchdog fences.

import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { scope } from "../../../../src/runtime/remote/profile.ts";
import { privatePath, SUPERVISION_MS, schema } from "./custody.ts";
import {
	assert,
	authorized,
	isolate,
	ownsRegistration,
	type Physical,
	withdraw,
} from "./fixture-site.ts";
import { type Entry, live } from "./journal.ts";

type Call = {
	action: string;
	generation: string;
	prior: string;
	installation: string;
	deadline: number;
	challenge: string;
};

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
type Input = { phase?: unknown; primary?: unknown; evidence?: { scope: string } } | null;
function current(db: Database): Entry {
	return JSON.parse(
		db.query<Record, []>("SELECT value FROM custody WHERE id=1").get()?.value ?? "",
	);
}

// Journal owners never touch site.db. Bridge operations take the journal
// reservation first, then serialize all effects with the independent guard.
function serialized<T>(file: string, apply: (db: Database, row: Entry) => T) {
	using journal = new Database(file, { readwrite: true, create: false });
	journal.run("PRAGMA busy_timeout=1000");
	using db = siteStore(file);
	return journal
		.transaction(() => db.transaction(() => apply(db, current(journal))).immediate())
		.immediate();
}
function siteStore(file: string) {
	const db = new Database(join(dirname(file), "site.db"), { readwrite: true, create: false });
	db.run("PRAGMA busy_timeout=1000");
	return db;
}
function authority(row: Entry, req: Call) {
	const now = Date.now();
	assert(req.generation === row.generation && req.installation === row.pins.identity.installation);
	assert(now < req.deadline && live(row));
	if (req.action !== "isolate") assert(now >= row.high && now < row.until);
}
function save(db: Database, state: Physical) {
	db.run("INSERT OR REPLACE INTO site VALUES(1,?)", [JSON.stringify(state)]);
}
// Commit the withdrawal identity first. A second transaction checks the
// current owner and supervision again before allowing the file to appear.
function reserve(file: string, root: string, req: Call, data: Input) {
	serialized(file, (db, row) => {
		authority(row, req);
		const state = physical(db, row);
		authorized(root, row, state);
		assert(req.prior === scope(row.pins.previous) && row.phase === "working");
		assert(
			state.held && state.installed && state.binding && data?.evidence?.scope === state.binding,
		);
		assert(!state.publication && !existsSync(join(root, "evidence")));
		db.run("INSERT INTO calls VALUES(?)", [req.challenge]);
		state.publication = JSON.stringify(data);
		save(db, state);
	});
}
export function effect(file: string, req: Call, data: Input, apply: () => unknown) {
	const root = dirname(file);
	if (req.action === "publish") reserve(file, root, req, data);
	return serialized(file, (db, row) => {
		authority(row, req);
		if (req.action === "watch" && row.phase !== data?.phase) return "changed";
		assert(req.prior === scope(row.pins.previous));
		const state = physical(db, row);
		if (req.action === "publish") assert(state.publication === JSON.stringify(data));
		else db.run("INSERT INTO calls VALUES(?)", [req.challenge]);
		if (req.action === "install") assert(data?.primary);
		const result = perform(root, row, state, req.action, data?.primary, apply);
		save(db, state);
		return result;
	});
}
function storedSite(db: Database): Physical | null {
	const stored = db.query<Record, []>("SELECT value FROM site").get();
	return stored ? JSON.parse(stored.value) : null;
}
function physical(db: Database, row: Entry): Physical {
	const state: Physical = storedSite(db) ?? { generation: row.generation, local: "running" };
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
	if (action === "isolate") return isolate(root, row, state, apply);
	const clock = authorized(root, row, state, action === "install" ? primary : undefined);
	if (action === "watch") state.nextCheck = clock + SUPERVISION_MS;
	transition(state, action, row.phase);
	if (action === "withdraw") {
		assert(withdraw(root, row, state));
		state.priorWithdrawn = true;
	}
	return apply();
}

export function transport<T>(root: string, id: string, send: () => T) {
	return serialized(join(root, "recovery.db"), (db, row) => {
		const state = physical(db, row);
		assert(state.installed && state.binding === id);
		authorized(root, row, state);
		return send();
	});
}
// Read the last committed owner without waiting for journal write access.
// Lost custody can revoke a site generation but can never grant authority.
function observedOwner(file: string) {
	try {
		privatePath(file);
		using journal = new Database(file, { readonly: true });
		journal.run("PRAGMA busy_timeout=1000");
		return schema.parse(current(journal));
	} catch {
		return null;
	}
}
function stillAuthorized(root: string, row: Entry | null, state: Physical) {
	if (!row) return false;
	try {
		authorized(root, row, state);
		return true;
	} catch {
		return false;
	}
}
export function guardFixture(file: string, id: string) {
	const root = dirname(file);
	using db = siteStore(file);
	db.transaction(() => {
		const stored = storedSite(db);
		if (stored && (stored.generation !== id || stored.isolated || stored.fenced)) return;
		const row = observedOwner(file);
		if (row && row.generation !== id) return;
		const state: Physical = stored ?? { generation: id, local: "running" };
		if (!stored && !row && !ownsRegistration(root, state)) return;
		if (stillAuthorized(root, row, state)) return;
		state.fenced = true;
		state.clearedOnFence = withdraw(root, row, state);
		save(db, state);
	}).immediate();
}
