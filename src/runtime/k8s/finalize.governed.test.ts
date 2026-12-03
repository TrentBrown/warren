/**
 * Governed delivery on the K8s finalize wire (docs/design/governed-delivery.md):
 * the intent projection keeps the legacy `push: false` while carrying the exact
 * commit, the result validator narrows the pod-reported delivery evidence, and
 * the entrypoint env flags a governed pod for bundle-only salvage.
 */
import { describe, expect, test } from "bun:test";
import type { FinalizeIntent } from "../contract.ts";
import { toInPodIntent } from "./finalize.ts";
import { parseFinalizeEntrypointEnv } from "./finalize-entrypoint.ts";
import { validateFinalizeResult } from "./finalize-wire.ts";

const SHA = "a".repeat(40);

function intent(over: Partial<FinalizeIntent> = {}): FinalizeIntent {
	return { branch: "warren/run_g", push: true, artifacts: [], commit: [], ...over };
}

function result(extra: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		pushed: true,
		commitsAhead: 1,
		emptyPush: false,
		dirty: false,
		workspacePlansBody: null,
		events: [],
		artifacts: {},
		prBranch: "warren/run_g",
		stages: [],
		...extra,
	};
}

const DELIVERY = {
	commit: SHA,
	branch: "warren/run_g",
	tree: "b".repeat(40),
	headAtFinalize: "c".repeat(40),
	headMatchesCommit: false,
	expectedRemoteSha: null,
	delivered: true,
	replayed: true,
};

describe("toInPodIntent (governed)", () => {
	test("projects delivery verbatim and keeps the legacy push:false", () => {
		const wire = toInPodIntent(
			intent({
				push: false,
				delivery: { mode: "governed", commit: SHA, expectedRemoteSha: null },
			}),
			"tok",
		);
		expect(wire.push).toBe(false);
		expect(wire.delivery).toEqual({ mode: "governed", commit: SHA, expectedRemoteSha: null });
		expect(wire.gitToken).toBe("tok");
	});

	test("a withheld governed intent carries the mode without a commit", () => {
		const wire = toInPodIntent(intent({ push: false, delivery: { mode: "governed" } }), undefined);
		expect(wire.delivery).toEqual({ mode: "governed" });
		expect("gitToken" in wire).toBe(false);
	});

	test("a standard intent has no delivery key", () => {
		const wire = toInPodIntent(intent(), undefined);
		expect("delivery" in wire).toBe(false);
		expect(wire.push).toBe(true);
	});
});

describe("validateFinalizeResult (governed delivery)", () => {
	test("accepts and preserves a well-formed delivery object", () => {
		const r = validateFinalizeResult(result({ delivery: DELIVERY }));
		expect(r.delivery).toEqual(DELIVERY);
	});

	test("keeps optional fields absent when the pod omitted them", () => {
		const { expectedRemoteSha: _e, replayed: _r, ...minimal } = DELIVERY;
		const r = validateFinalizeResult(result({ delivery: { ...minimal, commit: null } }));
		expect(r.delivery).toEqual({ ...minimal, commit: null });
		expect(r.delivery !== undefined && "expectedRemoteSha" in r.delivery).toBe(false);
		expect(r.delivery !== undefined && "replayed" in r.delivery).toBe(false);
	});

	test("carries a failure error string", () => {
		const r = validateFinalizeResult(
			result({ delivery: { ...DELIVERY, delivered: false, error: "rejected" } }),
		);
		expect(r.delivery?.error).toBe("rejected");
		expect(r.delivery?.delivered).toBe(false);
	});

	test("rejects wrong-typed delivery fields", () => {
		for (const bad of [
			{ ...DELIVERY, delivered: "yes" },
			{ ...DELIVERY, expectedRemoteSha: 7 },
			{ ...DELIVERY, headMatchesCommit: 1 },
			{ ...DELIVERY, replayed: "true" },
			{ ...DELIVERY, error: 3 },
			"not-an-object",
		]) {
			expect(() => validateFinalizeResult(result({ delivery: bad }))).toThrow();
		}
	});

	test("a result without delivery has no delivery key", () => {
		const r = validateFinalizeResult(result());
		expect("delivery" in r).toBe(false);
	});
});

describe("parseFinalizeEntrypointEnv (governed flag)", () => {
	const base = {
		WARREN_RUN_ID: "run_g",
		WARREN_API_URL: "http://warren:8080",
		WARREN_API_TOKEN: "tok",
	};

	test("is governed iff WARREN_DELIVERY_MODE=governed (trimmed)", () => {
		expect(parseFinalizeEntrypointEnv({ ...base, WARREN_DELIVERY_MODE: "governed" }).governed).toBe(
			true,
		);
		expect(
			parseFinalizeEntrypointEnv({ ...base, WARREN_DELIVERY_MODE: "  governed\n" }).governed,
		).toBe(true);
		expect(parseFinalizeEntrypointEnv(base).governed).toBe(false);
		expect(parseFinalizeEntrypointEnv({ ...base, WARREN_DELIVERY_MODE: "standard" }).governed).toBe(
			false,
		);
		expect(parseFinalizeEntrypointEnv({ ...base, WARREN_DELIVERY_MODE: "GOVERNED" }).governed).toBe(
			false,
		);
	});
});
