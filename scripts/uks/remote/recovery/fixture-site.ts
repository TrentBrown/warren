import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { relayConfig, scope } from "../../../../src/runtime/remote/profile.ts";
import { approval, inspect } from "../recovery-proof.ts";
import { SUPERVISION_MS } from "./custody.ts";
import { type Entry, live } from "./journal.ts";
export type Physical = {
	generation: string;
	nextCheck?: number;
	fenced?: boolean;
	held?: boolean;
	retired?: boolean;
	binding?: string;
	installed?: boolean;
	published?: boolean;
	publication?: string;
	priorWithdrawn?: boolean;
	clearedOnFence?: boolean;
	released?: boolean;
	isolated?: boolean;
	local: "running" | "stopped" | "restored";
};
function read(root: string, name: string) {
	return JSON.parse(readFileSync(join(root, name), "utf8"));
}
export function assert(ok: unknown): asserts ok {
	if (!ok) throw new Error("Refused fixture action");
}
// A trusted operator registers one generation against the site’s own pins.
// Never adopt a session or release a hold solely on the journal’s word.
function siteApproval(root: string, state: Physical) {
	const registration = read(root, "registration");
	const original = approval.parse(read(root, "pins"));
	assert(state.generation === registration.generation);
	assert(isDeepStrictEqual(original, approval.parse(registration.approved)));
	return original;
}
export function ownsRegistration(root: string, state: Physical) {
	try {
		siteApproval(root, state);
		return true;
	} catch {
		return false;
	}
}
export function registered(root: string, row: Entry, state: Physical) {
	const original = siteApproval(root, state);
	assert(row.generation === state.generation);
	assert(
		isDeepStrictEqual(row.pins.identity, original.identity) &&
			isDeepStrictEqual(row.pins.nodes, original.nodes),
	);
	const current = scope(row.pins.previous);
	const prior = scope(original.previous);
	if (row.phase === "armed" || row.phase === "working") assert(current === prior);
	else if (row.phase === "active" || row.phase === "bound")
		assert(state.published && current === state.binding);
	else assert(current === prior || (state.published && current === state.binding));
	return prior;
}
function exclusion(root: string, state: Physical) {
	try {
		return read(root, "interlock") === state.generation;
	} catch {
		return false;
	}
}
// Verify the live observation against the original installation even after
// the adapter has advanced the journal to the replacement binding.
function checkBinding(root: string, row: Entry, state: Physical, primary: unknown) {
	const pins = approval.parse(read(root, "pins"));
	const fact = inspect({ ...read(root, "observation"), at: Date.now() }, pins);
	const profile = relayConfig(primary, "fixture");
	const expected = {
		...pins.previous,
		session: profile.session,
		node: fact.node,
		backend: fact.backend,
		podIp: fact.podIp,
	};
	const id = scope(expected);
	assert(row.pins.identity.installation === pins.identity.installation);
	assert(fact.until > Date.now() && profile.expiresAt > Date.now());
	assert(scope(profile.link) === id && pins.previous.session !== profile.session);
	assert(scope(row.pins.previous) === (row.phase === "working" ? scope(pins.previous) : id));
	if (state.binding) assert(state.binding === id);
	// The file can only be visible before commit if the writer died. Readers
	// hold the same SQLite lock as the writer throughout a normal publication.
	if (state.publication && !state.published) assert(!existsSync(join(root, "evidence")));
	if (state.published) {
		const record = read(root, "evidence");
		assert(
			JSON.stringify(record) === state.publication &&
				record.evidence.scope === id &&
				Date.now() < record.validBefore &&
				record.validBefore <= fact.until,
		);
	}
	return id;
}
export function authorized(root: string, row: Entry, state: Physical, install?: unknown) {
	registered(root, row, state);
	if (row.phase === "active") assert(state.released && !state.held && state.installed);
	if (!state.released) assert(exclusion(root, state));
	const now = Date.now();
	assert(state.generation === row.generation && !state.isolated && !state.fenced);
	assert(["armed", "working", "bound", "active"].includes(row.phase));
	assert(now >= row.high && now < row.until && live(row));
	const clock = read(root, "site-clock");
	assert(Number.isSafeInteger(clock) && clock >= 0 && clock < (state.nextCheck ?? SUPERVISION_MS));
	if (install !== undefined) state.binding = checkBinding(root, row, state, install);
	if (state.installed) {
		assert(state.local === "running" && state.binding && (state.held || state.released));
		checkBinding(root, row, state, read(root, "stage").primary);
	}
	return clock;
}
export function rollback(root: string, state: Physical) {
	state.isolated = true;
	if (!exclusion(root, state)) state.held = false;
	if (state.held && state.retired) {
		state.local = "stopped";
		if (read(root, "rollback") !== true) return false;
		state.local = "restored";
	}
	if (state.local === "stopped") return false;
	state.held = false;
	return true;
}

// A replacement has an exact, durable publication intent even if the writer
// never acknowledged it. Prior evidence instead needs independent registration.
// Neither proof requires permission to restart or modify the primary.
export function withdraw(root: string, row: Entry | null, state: Physical) {
	const file = join(root, "evidence");
	let bytes: string;
	try {
		bytes = readFileSync(file, "utf8");
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code === "ENOENT";
	}
	try {
		if (state.clearedOnFence) return false;
		const id = JSON.parse(bytes).evidence.scope;
		if (state.publication !== undefined) {
			if (!state.binding || id !== state.binding || bytes !== state.publication) return false;
		} else {
			if (state.priorWithdrawn || state.binding || state.retired) return false;
			const prior = row ? registered(root, row, state) : scope(siteApproval(root, state).previous);
			if (id !== prior) return false;
		}
		unlinkSync(file);
		return true;
	} catch {
		return false;
	}
}
export function isolate(root: string, row: Entry, state: Physical, apply: () => unknown) {
	assert(row.phase === "isolating" && !state.isolated);
	state.fenced = true;
	const withdrawn = withdraw(root, row, state);
	try {
		registered(root, row, state);
		if (withdrawn) {
			const localSafe = rollback(root, state);
			return { isolated: true, withdrawn, localSafe: localSafe && apply() === true };
		}
	} catch {
		// Uncertain authority cannot justify changing the local primary.
	}
	return { isolated: false, withdrawn, localSafe: false };
}
