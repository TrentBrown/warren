import { describe, expect, test } from "bun:test";
import { ANONYMOUS_ACTOR, OPERATOR_ACTOR } from "../../auth.ts";
import { DELIVERY_EVENT_KINDS, projectEvent } from "./event-projection.ts";

/** The spectator view of one event's payload. */
function publicPayload(row: { kind: string; payloadJson: unknown }): unknown {
	return projectEvent(row, ANONYMOUS_ACTOR)?.payloadJson;
}

/**
 * Governed-delivery events (docs/design/governed-delivery.md) carry the same
 * data the run projection redacts: the operator's authorization, raw push
 * stderr and host paths. A spectator keeps only `outcome` and `reason`.
 */
describe("projectEvent governed-delivery redaction", () => {
	const failed = {
		kind: "reap.delivery_failed",
		payloadJson: {
			outcome: "failed",
			commit: "a".repeat(40),
			branch: "topic",
			error: "Command failed: git --git-dir=/data/runs/x push origin ...",
			headAtFinalize: "b".repeat(40),
		},
	};

	test("a spectator sees only the outcome and reason of a delivery event", () => {
		expect(publicPayload(failed)).toEqual({ outcome: "failed" });
		const withheld = {
			kind: "reap.delivery_withheld",
			payloadJson: { outcome: "withheld", reason: "no_authorization", commit: null },
		};
		expect(publicPayload(withheld)).toEqual({
			outcome: "withheld",
			reason: "no_authorization",
		});
	});

	test("a spectator sees an authorization event without the authorization", () => {
		const authorized = {
			kind: "delivery.authorized",
			payloadJson: { authorization: { commit: "a".repeat(40), branch: "t" }, replaces: null },
		};
		expect(publicPayload(authorized)).toEqual({});
	});

	test("the operator gets every delivery event untouched", () => {
		expect(projectEvent(failed, OPERATOR_ACTOR)).toBe(failed);
	});

	test("covers all five delivery event kinds", () => {
		expect([...DELIVERY_EVENT_KINDS].sort()).toEqual([
			"delivery.authorization_revoked",
			"delivery.authorized",
			"reap.delivery_delivered",
			"reap.delivery_failed",
			"reap.delivery_withheld",
		]);
	});
});
