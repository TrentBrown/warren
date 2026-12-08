import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { RUN_STEER_LIMIT, STEER_BODY_MAX_BYTES } from "../core/wire-steer.ts";
import { openSteerFixture, type SteerFixture } from "./service.test-helpers.ts";

/**
 * Every refusal in the spec's failure model (docs/issues/tb-warren-steer/spec.md
 * AC2): the status code's error class, and no steer row, inbox send, question
 * or steer event afterwards.
 */

let fx: SteerFixture;

beforeEach(async () => {
	fx = await openSteerFixture();
});

afterEach(async () => {
	await fx.close();
});

async function expectRefusal(
	runId: string,
	body: Record<string, unknown>,
	code: string,
): Promise<void> {
	const before = await fx.writes(runId);
	await expect(fx.steer(runId, body)).rejects.toMatchObject({ code });
	expect(await fx.writes(runId)).toEqual(before);
}

describe("sendSteer refusals store nothing — 400 malformed", () => {
	const malformed: [string, Record<string, unknown>][] = [
		["an unknown field", { body: "x", color: "red" }],
		["an empty body", { body: "   " }],
		["a missing body", { kind: "guidance" }],
		["an oversized body", { body: "x".repeat(STEER_BODY_MAX_BYTES + 1) }],
		["a NUL in the body", { body: "a\u0000b" }],
		["an unknown kind", { body: "x", kind: "command" }],
		["an explicit null kind", { body: "x", kind: null }],
		["a questionId on guidance", { body: "x", kind: "guidance", questionId: "qst_000000000000" }],
		["an answer without questionId", { body: "x", kind: "answer" }],
		["a malformed questionId", { body: "x", kind: "answer", questionId: "q1" }],
		["a malformed coordinatorId", { body: "x", kind: "guidance", coordinatorId: "c1" }],
		["an explicit null coordinatorId", { body: "x", kind: "guidance", coordinatorId: null }],
		[
			"coordinatorId with fromActor",
			{ body: "x", kind: "guidance", coordinatorId: "crd_000000000000", fromActor: "me" },
		],
		["a coordinator sender without a kind", { body: "x", coordinatorId: "crd_000000000000" }],
		["an explicit null workflowId", { body: "x", workflowId: null }],
		["a blank workflowId", { body: "x", workflowId: " " }],
		["an oversized workflowId", { body: "x", workflowId: "w".repeat(201) }],
		["an unknown priority", { body: "x", priority: "CRITICAL" }],
		["a blank fromActor", { body: "x", fromActor: "" }],
		["an explicit null fromActor", { body: "x", fromActor: null }],
		["an explicit null priority", { body: "x", priority: null }],
	];
	for (const [label, body] of malformed) {
		test(`refuses ${label}`, async () => {
			await expectRefusal(await fx.run(), body, "validation_error");
		});
	}

	test("refuses a terminal run", async () => {
		const runId = await fx.run();
		await fx.repos.runs.finalize(runId, "succeeded");
		await expectRefusal(runId, { body: "x", kind: "scope-change" }, "validation_error");
	});

	test("refuses a run without a sandbox (the spawn window)", async () => {
		await expectRefusal(await fx.run({ sandbox: false }), { body: "x" }, "validation_error");
	});
});

describe("sendSteer refusals store nothing — 404 unknown", () => {
	test("refuses an unknown run", async () => {
		await expect(fx.steer("run_000000000000", { body: "x" })).rejects.toMatchObject({
			code: "not_found",
		});
		expect(await fx.repos.steers.countByRun("run_000000000000")).toBe(0);
	});

	test("refuses an unknown coordinator", async () => {
		const runId = await fx.run();
		await expectRefusal(
			runId,
			{ body: "x", kind: "guidance", coordinatorId: "crd_000000000000" },
			"not_found",
		);
	});

	test("refuses an unknown question", async () => {
		const runId = await fx.run();
		await expectRefusal(
			runId,
			{ body: "x", kind: "answer", questionId: "qst_000000000000" },
			"not_found",
		);
	});
});

describe("sendSteer refusals store nothing — 409 conflicts", () => {
	test("refuses a coordinator steering another coordinator's worker or an untagged run", async () => {
		const mine = await fx.coordinator();
		const theirs = await fx.coordinator();
		const body = { body: "x", kind: "guidance", coordinatorId: mine };
		await expectRefusal(
			await fx.run({ coordinatorId: theirs }),
			body,
			"steer_not_coordinator_worker",
		);
		await expectRefusal(await fx.run(), body, "steer_not_coordinator_worker");
	});

	test("refuses a workflowId that differs from the run's workflow tag", async () => {
		const runId = await fx.run({ workflowId: "wf-a" });
		await expectRefusal(runId, { body: "x", workflowId: "wf-b" }, "steer_workflow_mismatch");
	});

	test("refuses an answer to an answered, withdrawn or other run's question", async () => {
		const runId = await fx.run();
		const answered = await fx.question(runId);
		await fx.repos.questions.transitionFromOpen(answered, {
			state: "answered",
			answer: { optionId: "a", note: null, labels: [], revision: 1, answeredAt: "t" },
			at: "t",
		});
		const withdrawn = await fx.question(runId);
		await fx.repos.questions.transitionFromOpen(withdrawn, {
			state: "withdrawn",
			withdrawal: { by: "console", note: null, at: "t" },
			at: "t",
		});
		const elsewhere = await fx.question(await fx.run());
		for (const questionId of [answered, withdrawn, elsewhere]) {
			await expectRefusal(
				runId,
				{ body: "x", kind: "answer", questionId },
				"steer_question_not_answerable",
			);
		}
	});

	test("accepts an answer to an open question that names no run", async () => {
		const runId = await fx.run();
		const questionId = await fx.question(null);
		const { steer } = await fx.steer(runId, { body: "x", kind: "answer", questionId });
		expect(steer.disposition).toBe("delivered");
	});

	test("refuses a steer a running spawn-only harness cannot consume", async () => {
		const runId = await fx.run({ steering: "spawn-only" });
		await expectRefusal(runId, { body: "x", kind: "guidance" }, "state_transition_error");
	});

	test(`refuses the steer after the run's ${RUN_STEER_LIMIT}th`, async () => {
		const runId = await fx.run();
		const base = {
			runId,
			sentAt: "2026-12-08T09:00:00.000Z",
			principal: "operator",
			senderKind: "operator" as const,
			senderVerification: "asserted",
			kind: "guidance" as const,
			kindSource: "declared" as const,
			body: "filler",
			priority: "normal" as const,
			disposition: "delivered" as const,
		};
		for (let i = 0; i < RUN_STEER_LIMIT; i++) {
			await fx.repos.steers.insert({ ...base, id: `stc_${String(i).padStart(12, "0")}` });
		}
		await expectRefusal(runId, { body: "x", kind: "guidance" }, "run_steer_limit");
	});
});

describe("sendSteer refusals — 422 secret in a scope change", () => {
	test("refuses a scope change whose body carries a credential", async () => {
		const runId = await fx.run();
		await expectRefusal(
			runId,
			{ body: "use ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", kind: "scope-change" },
			"question_input_rejected",
		);
	});
});
