import { describe, expect, test } from "bun:test";
import { ANONYMOUS_ACTOR, OPERATOR_ACTOR } from "../../auth.ts";
import { projectEvent } from "./event-projection.ts";

/**
 * Steer events (docs/design/steering-authority.md): a spectator never sees a
 * refused or failed steer, and sees a delivered one without its asserted
 * sender, inbox `fromActor`, question link or workflow ID.
 */
describe("projectEvent steer redaction", () => {
	const sent = {
		kind: "steer.sent",
		payloadJson: {
			messageId: "msg_aaaaaaaaaaaa",
			priority: "normal",
			fromActor: "coordinator:crd_aaaaaaaaaaaa",
			body: "prefer the smaller fix",
			steerId: "stc_aaaaaaaaaaaa",
			kind: "answer",
			sender: { kind: "coordinator", coordinatorId: "crd_aaaaaaaaaaaa", label: null },
			questionId: "qst_aaaaaaaaaaaa",
			workflowId: "wf-1",
		},
	};

	test("a spectator sees steer.sent without the operator-only fields", () => {
		expect(projectEvent(sent, ANONYMOUS_ACTOR)?.payloadJson as unknown).toEqual({
			messageId: "msg_aaaaaaaaaaaa",
			priority: "normal",
			body: "prefer the smaller fix",
			steerId: "stc_aaaaaaaaaaaa",
			kind: "answer",
		});
	});

	test("a spectator never sees steer.refused or steer.failed", () => {
		for (const kind of ["steer.refused", "steer.failed"]) {
			expect(projectEvent({ kind, payloadJson: { steerId: "stc_x" } }, ANONYMOUS_ACTOR)).toBeNull();
		}
	});

	test("the operator gets every steer event untouched", () => {
		expect(projectEvent(sent, OPERATOR_ACTOR)).toBe(sent);
	});
});
