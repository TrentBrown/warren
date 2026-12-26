import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Inert markers only. See docs/relay-identity-storage.md for the model's limits.
const first = { device: "fixture-a", revision: 1 };
const newer = { ...first, revision: 2 };
type Marker = typeof first;

// Model one state field, with a separate object version for conditional PUT.
// GET returns a copy. A writer can hold older field data than its latest GET.
function secret() {
	let data: Marker | undefined;
	let version = 0;
	let accessible = true;
	function get() {
		if (!accessible) throw new Error("access denied");
		return { data: data && { ...data }, version };
	}
	return {
		get,
		write(value: Marker, expectedVersion?: number) {
			const current = get();
			if (expectedVersion !== undefined && expectedVersion !== current.version) {
				throw new Error("conflict");
			}
			data = { ...value };
			version++;
		},
		denyAccess() {
			accessible = false;
		},
	};
}

// Separate, trusted custody record. Only an independent observer can confirm
// release. No storage operation here proves that a previous process has exited.
function custody(expected: Marker) {
	let owner: symbol | "unknown" | undefined;
	const revoked = new Set<string>();
	function check(holder: symbol) {
		if (owner !== holder) throw new Error("ownership lost");
	}
	return {
		claim(stored: Marker | undefined) {
			if (owner !== undefined) throw new Error("release unconfirmed");
			if (!stored) throw new Error("storage unavailable");
			if (revoked.has(stored.device)) throw new Error("retired");
			if (stored.device !== expected.device || stored.revision !== expected.revision) {
				throw new Error("unexpected state");
			}
			owner = Symbol();
			return owner;
		},
		loseContact(holder: symbol) {
			check(holder);
			owner = "unknown";
		},
		confirmExitAndDetach() {
			owner = undefined;
		},
		replaceRevoked(fresh: Marker) {
			if (owner !== undefined) throw new Error("release unconfirmed");
			revoked.add(expected.device);
			if (revoked.has(fresh.device)) throw new Error("retired");
			expected = fresh;
		},
		check,
	};
}

describe("relay identity storage offline", () => {
	test("reopens the same disk marker only after a guarded handoff", () => {
		const dir = mkdtempSync(join(tmpdir(), "relay-marker-"));
		try {
			const file = join(dir, "state");
			writeFileSync(file, JSON.stringify(first), { flag: "wx", mode: 0o600 });
			const guard = custody(first);
			const original = guard.claim(first);
			expect(() => guard.claim(first)).toThrow("release unconfirmed");
			guard.confirmExitAndDetach();
			const reopened = JSON.parse(readFileSync(file, "utf8"));
			expect(reopened).toEqual(first);
			const replacement = guard.claim(reopened);
			guard.check(replacement);
			expect(() => guard.check(original)).toThrow("ownership lost");
		} finally {
			rmSync(dir, { recursive: true });
		}
	});

	test("loads the same marker on orderly replacement from a pre-created Secret", () => {
		const store = secret();
		const empty = store.get();
		expect(empty.data).toBeUndefined();
		store.write(first, empty.version);
		const enrolled = store.get();
		store.write(newer, enrolled.version);
		const restarted = store.get();
		expect(restarted.data?.device).toBe(enrolled.data?.device);
		expect(restarted.data).toEqual(newer);
	});

	test("allows independent readers to retain the same identity after API access ends", () => {
		const store = secret();
		store.write(first);
		const a = store.get().data;
		const b = store.get().data;
		expect(a).not.toBe(b);
		store.denyAccess();
		expect(() => store.get()).toThrow("access denied");
		expect(() => store.write(newer)).toThrow("access denied");
		expect(a).toEqual(first);
		expect(b).toEqual(first);
	});

	for (const verb of ["PUT", "PATCH"]) {
		test(`accepts stale field data via ${verb} after another holder advances state`, () => {
			const store = secret();
			store.write(first);
			const stale = store.get();
			if (!stale.data) throw new Error("missing fixture");
			const peer = store.get();
			store.write(newer, peer.version);
			if (verb === "PUT") {
				expect(() => store.write(first, stale.version)).toThrow("conflict");
			}
			const current = store.get();
			expect(current.data).toEqual(newer);
			store.write(stale.data, verb === "PUT" ? current.version : undefined);
			expect(store.get().data).toEqual(first);
		});
	}

	test("blocks both sides on lost ownership until independent release", () => {
		const guard = custody(newer);
		const holder = guard.claim(newer);
		guard.loseContact(holder);
		expect(() => guard.check(holder)).toThrow("ownership lost");
		expect(() => guard.claim(newer)).toThrow("release unconfirmed");
		expect(() => guard.replaceRevoked(first)).toThrow("release unconfirmed");
		guard.confirmExitAndDetach();
		expect(() => guard.claim(undefined)).toThrow("storage unavailable");
		expect(() => guard.claim(first)).toThrow("unexpected state");
		expect(() => guard.claim({ ...newer, device: "wrong" })).toThrow("unexpected state");
		guard.check(guard.claim(newer));
	});

	test("uses fresh enrollment after revocation and rolls back only the configuration", () => {
		const guard = custody(first);
		const old = guard.claim(first);
		guard.confirmExitAndDetach();
		expect(() => guard.replaceRevoked(newer)).toThrow("retired");
		const fresh = { device: "fixture-b", revision: 1 };
		guard.replaceRevoked(fresh);
		expect(() => guard.claim(first)).toThrow("retired");
		const replacement = guard.claim(fresh);
		guard.check(replacement);
		guard.confirmExitAndDetach();
		// A compatible previous template must reopen current state, not a backup.
		expect(() => guard.claim(first)).toThrow("retired");
		guard.check(guard.claim(fresh));
		expect(() => guard.check(old)).toThrow("ownership lost");
		expect(() => guard.check(replacement)).toThrow("ownership lost");
	});
});
