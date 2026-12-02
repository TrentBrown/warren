import { describe, expect, test } from "bun:test";
import type { FinalizeResult } from "../../runtime/contract.ts";
import { deliveryIntentFor, type GovernedPlan, governedResult } from "./governed-delivery.ts";

const SHA = "a".repeat(40);
const AUTH = {
	commit: SHA,
	branch: "topic",
	openPr: false,
	authorizedAt: "2026-12-02T00:00:00.000Z",
} as const;
const DELIVER: GovernedPlan = { deliver: true, authorization: AUTH };

function result(delivery?: FinalizeResult["delivery"]): FinalizeResult {
	return {
		pushed: false,
		commitsAhead: null,
		emptyPush: false,
		dirty: false,
		workspacePlansBody: null,
		artifacts: {},
		prBranch: null,
		stages: [],
		events: [],
		...(delivery !== undefined ? { delivery } : {}),
	};
}

describe("deliveryIntentFor", () => {
	test("carries the commit only when deliverable", () => {
		expect(deliveryIntentFor(DELIVER)).toEqual({ mode: "governed", commit: SHA });
		expect(
			deliveryIntentFor({ deliver: false, reason: "no_authorization", authorization: null }),
		).toEqual({ mode: "governed" });
	});

	test("forwards a create-only lease (null) and a pinned lease", () => {
		const nullLease: GovernedPlan = {
			deliver: true,
			authorization: { ...AUTH, expectedRemoteSha: null },
		};
		expect(deliveryIntentFor(nullLease)).toEqual({
			mode: "governed",
			commit: SHA,
			expectedRemoteSha: null,
		});
	});
});

describe("governedResult", () => {
	test("fails closed when the backend ignored the delivery intent (an older finalize)", () => {
		const r = governedResult(DELIVER, result(), "topic", "t");
		expect(r.outcome).toBe("failed");
		expect(r.error).toContain("no governed delivery");
	});

	test("reports delivered with drift evidence when HEAD moved past the commit", () => {
		const r = governedResult(
			DELIVER,
			result({
				commit: SHA,
				branch: "topic",
				tree: "t".repeat(40),
				headAtFinalize: "b".repeat(40),
				headMatchesCommit: false,
				delivered: true,
			}),
			"topic",
			"t",
		);
		expect(r).toMatchObject({ outcome: "delivered", headMatchesCommit: false, commit: SHA });
	});

	test("reports withheld with the plan's reason and the backend's HEAD", () => {
		const r = governedResult(
			{ deliver: false, reason: "run_failed", authorization: AUTH },
			result({
				commit: null,
				branch: "topic",
				tree: null,
				headAtFinalize: SHA,
				headMatchesCommit: false,
				delivered: false,
			}),
			"topic",
			"t",
		);
		expect(r).toMatchObject({ outcome: "withheld", reason: "run_failed", headAtFinalize: SHA });
	});
});
