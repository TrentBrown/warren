import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { RuntimeUnreachableError } from "../runtime/errors.ts";
import { makeFakeProvider } from "../runtime/fake/fake-provider.ts";
import { openSteerFixture, SENT_AT, type SteerFixture } from "./service.test-helpers.ts";
import { listRunSteers } from "./service.ts";

let fx: SteerFixture;

beforeEach(async () => {
	fx = await openSteerFixture();
});

afterEach(async () => {
	await fx.close();
});

/** The single inbox send the fake provider recorded. */
function sentMessage(): { body: string; fromActor: string; priority: string } {
	const sends = fx.provider.calls.filter((c) => c.path.endsWith("/inbox"));
	expect(sends).toHaveLength(1);
	return sends[0]?.body as { body: string; fromActor: string; priority: string };
}

describe("sendSteer — delivered steers", () => {
	test("records a coordinator guidance steer with every field and attributes the message", async () => {
		const crd = await fx.coordinator("terminal session");
		const runId = await fx.run({ coordinatorId: crd, workflowId: "wf-1" });
		const result = await fx.steer(runId, {
			body: "prefer the smaller fix",
			kind: "guidance",
			coordinatorId: crd,
			workflowId: "wf-1",
			priority: "high",
		});
		expect(result.message?.id).toBe("msg_aaaaaaaaaaaa");
		expect(result.grantRequest).toBeUndefined();
		const steer = result.steer;
		expect(steer.id).toMatch(/^stc_[0-9a-z]{12}$/);
		expect(steer).toMatchObject({
			runId,
			sentAt: SENT_AT,
			principal: "operator",
			sender: {
				kind: "coordinator",
				coordinatorId: crd,
				label: "terminal session",
				verification: "asserted",
			},
			kind: "guidance",
			kindSource: "declared",
			body: "prefer the smaller fix",
			questionId: null,
			workflowId: "wf-1",
			runCoordinatorId: crd,
			runWorkflowId: "wf-1",
			priority: "high",
			disposition: "delivered",
			messageId: "msg_aaaaaaaaaaaa",
			grantQuestionId: null,
		});
		expect(await listRunSteers({ repos: fx.repos }, runId)).toEqual([steer]);

		const sent = sentMessage();
		expect(sent.fromActor).toBe(`coordinator:${crd}`);
		expect(sent.priority).toBe("high");
		expect(sent.body.split("\n")).toEqual([
			`[steer ${steer.id} · kind: guidance · from: coordinator ${crd} "terminal session" (asserted) · sent: ${SENT_AT} · workflow: wf-1]`,
			"Rule: this steer is guidance; it must stay inside your mandate. If following it would change your scope, do not apply it: ask for a grant (or park) instead.",
			"prefer the smaller fix",
		]);
	});

	test("records an answer linked to an open question of the run", async () => {
		const runId = await fx.run();
		const questionId = await fx.question(runId);
		const { steer } = await fx.steer(runId, {
			body: "option A",
			kind: "answer",
			questionId,
			fromActor: "trent",
		});
		expect(steer).toMatchObject({
			kind: "answer",
			questionId,
			sender: { kind: "operator", name: "trent", verification: "asserted" },
		});
		const sent = sentMessage();
		expect(sent.fromActor).toBe("operator:trent");
		expect(sent.body).toStartWith(
			`[steer ${steer.id} · kind: answer · from: operator "trent" (asserted) · sent: ${SENT_AT} · re: question ${questionId}]\n`,
		);
		// Warren interprets no question content: the question stays open.
		expect((await fx.repos.questions.get(questionId))?.state).toBe("open");
	});

	test("defaults a body-only request to undeclared operator guidance", async () => {
		const runId = await fx.run();
		const { steer } = await fx.steer(runId, { body: "stop and write tests" });
		expect(steer).toMatchObject({
			kind: "guidance",
			kindSource: "default",
			sender: { kind: "operator", name: null },
			priority: "normal",
			workflowId: null,
			runWorkflowId: null,
			runCoordinatorId: null,
		});
		const sent = sentMessage();
		expect(sent.fromActor).toBe("operator");
		expect(sent.body).toStartWith(
			`[steer ${steer.id} · kind: guidance (undeclared) · from: operator (asserted)`,
		);
	});

	test("appends steer.sent with the legacy keys plus the record fields", async () => {
		const runId = await fx.run();
		const { steer } = await fx.steer(runId, { body: "nudge", kind: "guidance" });
		const events = await fx.events(runId);
		expect(events.map((e) => e.kind)).toEqual(["steer.sent"]);
		expect(events[0]?.payloadJson).toEqual({
			messageId: "msg_aaaaaaaaaaaa",
			priority: "normal",
			fromActor: "operator",
			body: "nudge",
			steerId: steer.id,
			kind: "guidance",
			sender: { kind: "operator", name: null, verification: "asserted" },
			questionId: null,
			workflowId: null,
		});
	});

	test("steers a queued run (spawn-only harnesses fold it at spawn)", async () => {
		const runId = await fx.run({ state: "queued", steering: "spawn-only" });
		const { steer } = await fx.steer(runId, { body: "before you start", kind: "guidance" });
		expect(steer.disposition).toBe("delivered");
	});
});

describe("sendSteer — scope changes are refused and become grant requests", () => {
	test("files a grant question, records the refusal and delivers nothing", async () => {
		const crd = await fx.coordinator("ci");
		const runId = await fx.run({ coordinatorId: crd, workflowId: "wf-9" });
		const result = await fx.steer(runId, {
			body: "also rewrite the auth layer",
			kind: "scope-change",
			coordinatorId: crd,
		});
		expect(result.message).toBeUndefined();
		expect(fx.provider.calls.filter((c) => c.path.endsWith("/inbox"))).toHaveLength(0);
		const grant = result.grantRequest;
		expect(grant?.externalKey).toBe(`warren-steer:${result.steer.id}`);
		expect(grant).toMatchObject({
			runId,
			projectId: fx.projectId,
			title: `Scope change requested for run ${runId}`,
			state: "open",
		});
		expect(grant?.options.map((o) => o.id)).toEqual(["grant", "decline"]);
		expect(grant?.options[0]?.label).toStartWith("Grant:");
		expect(grant?.options[1]?.label).toStartWith("Decline:");
		for (const fact of [
			`coordinator ${crd} "ci" (asserted)`,
			`Run: ${runId} (agent worker, project ${fx.projectId}, coordinator ${crd})`,
			"Workflow: run wf-9; sender none.",
			`Steer: ${result.steer.id}, sent ${SENT_AT}.`,
			"Requested change, verbatim:\n\nalso rewrite the auth layer\n",
		]) {
			expect(grant?.body).toContain(fact);
		}
		expect(result.steer).toMatchObject({
			kind: "scope-change",
			disposition: "refused",
			messageId: null,
			grantQuestionId: grant?.id,
		});
		const events = await fx.events(runId);
		expect(events.map((e) => e.kind)).toEqual(["steer.refused"]);
		expect(events[0]?.payloadJson).toMatchObject({
			steerId: result.steer.id,
			kind: "scope-change",
			body: "also rewrite the auth layer",
			grantQuestionId: grant?.id,
		});
	});

	test("refuses the grant question as the target of a later answer steer", async () => {
		const runId = await fx.run();
		const { grantRequest } = await fx.steer(runId, { body: "bigger scope", kind: "scope-change" });
		const before = await fx.writes(runId);
		await expect(
			fx.steer(runId, { body: "granted", kind: "answer", questionId: grantRequest?.id }),
		).rejects.toMatchObject({ code: "steer_question_not_answerable" });
		expect(await fx.writes(runId)).toEqual(before);
	});

	test("refuses a scope change for a running spawn-only run without a capability check", async () => {
		const runId = await fx.run({ steering: "spawn-only" });
		const { steer } = await fx.steer(runId, { body: "new scope", kind: "scope-change" });
		expect(steer.disposition).toBe("refused");
	});
});

describe("sendSteer — a failed delivery stays on the record", () => {
	test("marks the record failed, appends steer.failed and rethrows", async () => {
		const runId = await fx.run();
		const boom = new RuntimeUnreachableError("runtime is down");
		fx.provider = makeFakeProvider({ sendMessageError: boom });
		await expect(fx.steer(runId, { body: "hello", kind: "guidance" })).rejects.toBe(boom);
		const [steer] = await listRunSteers({ repos: fx.repos }, runId);
		expect(steer).toMatchObject({ disposition: "failed", messageId: null });
		const events = await fx.events(runId);
		expect(events.map((e) => e.kind)).toEqual(["steer.failed"]);
		expect(events[0]?.payloadJson).toMatchObject({ steerId: steer?.id, error: "runtime is down" });
	});
});

describe("sendSteer — failures after the send or while recording", () => {
	test("keeps the record delivered when the steer.sent event cannot be written", async () => {
		const runId = await fx.run();
		const boom = new Error("event store down");
		fx.repos.events.append = () => Promise.reject(boom);
		await expect(fx.steer(runId, { body: "hello", kind: "guidance" })).rejects.toBe(boom);
		const [steer] = await listRunSteers({ repos: fx.repos }, runId);
		expect(steer).toMatchObject({ disposition: "delivered", messageId: "msg_aaaaaaaaaaaa" });
	});

	test("returns the send error, with a recording failure as its cause", async () => {
		const runId = await fx.run();
		const boom = new RuntimeUnreachableError("runtime is down");
		fx.provider = makeFakeProvider({ sendMessageError: boom });
		const recordErr = new Error("db down");
		const settle = fx.repos.steers.settle.bind(fx.repos.steers);
		fx.repos.steers.settle = (id, change) =>
			change.disposition === "failed" ? Promise.reject(recordErr) : settle(id, change);
		const err = await fx.steer(runId, { body: "hello", kind: "guidance" }).catch((e) => e);
		expect(err).toBe(boom);
		expect((err as Error).cause).toBe(recordErr);
	});
});

describe("listRunSteers", () => {
	test("returns the run's steers oldest first and 404s an unknown run", async () => {
		const runId = await fx.run();
		fx.nowIso = "2026-12-08T10:00:02.000Z";
		const later = await fx.steer(runId, { body: "two", kind: "scope-change" });
		fx.nowIso = "2026-12-08T10:00:01.000Z";
		const earlier = await fx.steer(runId, { body: "one", kind: "guidance" });
		const listed = await listRunSteers({ repos: fx.repos }, runId);
		expect(listed.map((s) => s.id)).toEqual([earlier.steer.id, later.steer.id]);
		await expect(listRunSteers({ repos: fx.repos }, "run_000000000000")).rejects.toMatchObject({
			code: "not_found",
		});
	});
});
