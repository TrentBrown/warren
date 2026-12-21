// A disposable physical interlock. Serialize the authority check with every
// file effect against concurrent journal transitions, including watchdog fences.

import { Database } from "bun:sqlite";
import { readFileSync, rmSync } from "node:fs";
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
type Physical = {
	nextCheck?: number;
	fenced?: boolean;
	held: boolean;
	retired: boolean;
	installed: boolean;
	published: boolean;
	released: boolean;
	isolated: boolean;
};
type Record = { value: string };
function assert(ok: boolean): asserts ok {
	if (!ok) throw new Error("Refused fixture action");
}
function transition(state: Physical, action: string, phase: Entry["phase"]) {
	if (action === "isolate") {
		assert(phase === "isolating" && !state.isolated);
		state.isolated = true;
		state.held = false;
		return;
	}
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
		return;
	}
	assert(state.retired);
	if (action === "install") {
		assert(!state.installed);
		state.installed = true;
	} else if (action === "publish") {
		assert(state.installed && !state.published);
		state.published = true;
	}
}
export function effect(file: string, req: Call, phase: unknown, apply: () => unknown) {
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
			if (req.action === "watch" && row.phase !== phase) return "changed";
			assert(req.prior === scope(row.pins.previous));
			db.run("CREATE TABLE IF NOT EXISTS site(id INTEGER PRIMARY KEY,value TEXT)");
			db.run("CREATE TABLE IF NOT EXISTS calls(challenge TEXT PRIMARY KEY)");
			db.run("INSERT INTO calls VALUES(?)", [req.challenge]);
			const state: Physical = JSON.parse(
				db.query<Record, []>("SELECT value FROM site").get()?.value ?? "{}",
			);
			checkSupervision(state, req.action, siteTime(file));
			transition(state, req.action, row.phase);
			db.run("INSERT OR REPLACE INTO site VALUES(1,?)", [JSON.stringify(state)]);
			return apply();
		})
		.immediate();
}

// The lab controls a separate monotonic clock for the supervision schedule.
// The authorization and evidence windows continue to use real time.
function siteTime(file: string) {
	const now = JSON.parse(readFileSync(join(dirname(file), "site-clock"), "utf8"));
	assert(Number.isSafeInteger(now) && now >= 0);
	return now;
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
		const state: Physical = JSON.parse(
			db.query<Record, []>("SELECT value FROM site").get()?.value ?? "{}",
		);
		if (state.isolated || state.fenced) return;
		if (siteTime(file) < (state.nextCheck ?? 1000) && Date.now() < row.until && live(row)) return;
		state.fenced = true;
		db.run("UPDATE site SET value=?", [JSON.stringify(state)]);
		rmSync(join(dirname(file), "evidence"), { force: true });
	}).immediate();
}

function checkSupervision(state: Physical, action: string, clock: number) {
	if (action === "isolate") return;
	assert(!state.fenced && clock < (state.nextCheck ?? 1000));
	if (action === "watch") state.nextCheck = clock + 1000;
}
