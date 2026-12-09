import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { pollRunInbox } from "../runs/inbox.ts";
import { makeFakeProvider } from "../runtime/fake/fake-provider.ts";
import { sendK8sMessage } from "../runtime/k8s/send-message.ts";
import { openSteerFixture, SENT_AT, type SteerFixture } from "./service.test-helpers.ts";
import { sendSteer } from "./service.ts";

/**
 * The warren side of acceptance scenario 38 without a cluster
 * (docs/design/steering-authority.md §2): through the K8s provider's
 * `run_inbox` send path, the in-pod poll (`GET /runs/:id/inbox`) drains the
 * attributed body and the asserted sender as `fromActor`.
 */

let fx: SteerFixture;

beforeEach(async () => {
	fx = await openSteerFixture();
});

afterEach(async () => {
	await fx.close();
});

describe("steer delivery over the K8s run_inbox", () => {
	test("the in-pod poll drains the attributed body and the operator sender", async () => {
		const runId = await fx.run();
		const provider = makeFakeProvider({});
		provider.sendMessage = (handle, msg) => sendK8sMessage(fx.repos.runInbox, handle, msg);
		const { steer, message } = await sendSteer(
			{ repos: fx.repos, runtimeProvider: provider, now: () => new Date(SENT_AT) },
			runId,
			{ body: "fold in the network-policy note", fromActor: "acceptance-harness" },
			"operator",
		);
		const { messages } = await pollRunInbox({ runId, repos: fx.repos });
		expect(messages.map((m) => m.id)).toEqual([message?.id ?? ""]);
		const delivered = messages[0];
		expect(delivered?.fromActor).toBe("operator:acceptance-harness");
		expect(delivered?.body.split("\n")).toEqual([
			`[steer ${steer.id} · kind: guidance (undeclared) · from: operator "acceptance-harness" (asserted) · sent: ${SENT_AT}]`,
			"Rule: this steer is guidance; it must stay inside your mandate. If following it would change your scope, do not apply it: ask for a grant (or park) instead.",
			"fold in the network-policy note",
		]);
		expect(steer).toMatchObject({ disposition: "delivered", messageId: message?.id });
	});
});
