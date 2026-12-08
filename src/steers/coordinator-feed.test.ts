import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { listCoordinatorWorkers } from "../coordinators/service.ts";
import { openSteerFixture, type SteerFixture } from "./service.test-helpers.ts";

/**
 * Steers in the coordinator change feed (docs/design/steering-authority.md,
 * spec AC6): each worker carries its steer summaries, and a new steer lists
 * the worker again under `changedSince` with every steer it has.
 */

let fx: SteerFixture;

beforeEach(async () => {
	fx = await openSteerFixture();
});

afterEach(async () => {
	await fx.close();
});

function list(coordinatorId: string, changedSince: string | null) {
	const r = fx.repos;
	return listCoordinatorWorkers(
		{ coordinators: r.coordinators, events: r.events, questions: r.questions, steers: r.steers },
		coordinatorId,
		changedSince,
	);
}

describe("coordinator worker list — steers", () => {
	test("lists a newly steered worker with every one of its steers", async () => {
		const crd = await fx.coordinator();
		const steered = await fx.run({ coordinatorId: crd });
		const quiet = await fx.run({ coordinatorId: crd });
		const first = await list(crd, null);
		expect(first.runs.map((w) => w.steers)).toEqual([[], []]);

		fx.nowIso = "2026-12-08T10:00:01.000Z";
		const a = await fx.steer(steered, { body: "one", kind: "guidance", coordinatorId: crd });
		fx.nowIso = "2026-12-08T10:00:02.000Z";
		const b = await fx.steer(steered, { body: "two", kind: "scope-change" });

		const changed = await list(crd, first.cursor);
		expect(changed.runs.map((w) => w.id)).toEqual([steered]);
		expect(changed.runs[0]?.steers).toEqual([
			{
				id: a.steer.id,
				kind: "guidance",
				disposition: "delivered",
				sentAt: "2026-12-08T10:00:01.000Z",
				senderKind: "coordinator",
				coordinatorId: crd,
			},
			{
				id: b.steer.id,
				kind: "scope-change",
				disposition: "refused",
				sentAt: "2026-12-08T10:00:02.000Z",
				senderKind: "operator",
				coordinatorId: null,
			},
		]);
		expect((await list(crd, changed.cursor)).runs).toEqual([]);
		expect(quiet).not.toBe(steered);
	});
});
