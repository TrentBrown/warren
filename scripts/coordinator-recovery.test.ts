import { describe, expect, test } from "bun:test";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeCursor } from "../src/coordinators/cursor.ts";
import {
	type CoordinatorServer,
	coordinatorAuth,
	dispatch,
	OPERATOR_HEADERS,
	startCoordinator,
	startCoordinatorServer,
} from "../src/server/handlers/coordinators.test-helpers.ts";
import {
	CHECKPOINT,
	conflicts,
	DECISION,
	invalidStatuses,
	PR,
	status,
} from "./coordinator-recovery-fixture.ts";
import {
	CURSOR,
	disputedReferences,
	fixture,
	NORMAL,
	neverParked,
	PARENT,
	PROJECT,
	RUN,
	recover,
	snapshotFixture,
	stub,
	WF,
} from "./coordinator-recovery-harness.ts";

const OTHER = `wf-${"b".repeat(32)}`;
const LEGACY = `wf-${"c".repeat(32)}`;

async function spawnWorker(
	server: CoordinatorServer,
	grant: { coordinatorId?: string },
	workflowId?: string,
) {
	// Mirror the grant routing fields in GateReeve buildWorkloadRequest at 11d7fc3f.
	const reply = await dispatch(
		server,
		{
			coordinatorId: grant.coordinatorId,
			...(workflowId && { workflowId, delivery: { mode: "governed" } }),
		},
		OPERATOR_HEADERS,
	);
	expect(reply.status, JSON.stringify(reply.body)).toBe(201);
	return (reply.body.run as { id: string }).id;
}

describe("recover.mjs", () => {
	test("recovers a replaced workflow and its decision without trusting local history", async () => {
		const s = await startCoordinatorServer(coordinatorAuth("public"));
		try {
			const dir = fixture('exec "$CLI" "$@"');
			const parent = await startCoordinator(s, OPERATOR_HEADERS);
			const other = await startCoordinator(s, OPERATOR_HEADERS);
			const grant = Object.freeze({
				coordinatorId: parent,
				continuationAllowance: 1,
				mandate: { goal: "Exercise a disposable fixture", constraints: ["Use the fake provider"] },
				authority: {
					kind: "human-confirmed",
					instruction: "Run the fixture",
					context: "Synthetic operator",
				},
			});
			const first = await spawnWorker(s, grant, WF);
			const unrelated = await spawnWorker(s, { coordinatorId: other }, OTHER);
			const ordinary = await spawnWorker(s, grant);
			const latest = await spawnWorker(s, grant, WF);
			const legacy = await spawnWorker(s, {}, LEGACY);
			const before = s.providerCalls.filter((c) => c.method === "POST").length;
			writeFileSync(
				join(dir, WF),
				JSON.stringify(status(WF, parent, [first, latest], s.projectId)),
			);
			writeFileSync(
				join(dir, LEGACY),
				JSON.stringify(status(LEGACY, undefined, [legacy], s.projectId)),
			);
			writeFileSync(
				join(dir, OTHER),
				JSON.stringify(status(OTHER, other, [unrelated], s.projectId)),
			);
			const index = join(dir, "warren-coordinator", `${parent}.workflows`);
			writeFileSync(index, WF);
			unlinkSync(index);
			for (const stale of [false, true]) {
				if (stale) writeFileSync(index, [OTHER, OTHER, LEGACY].join("\n"));
				const { report, reads } = await recover(dir, parent, [], s.base);
				expect(report.workflows).toEqual([
					{ workflowId: WF, runId: latest, status: "parked", prUrl: PR, decision: DECISION },
				]);
				expect(report.ordinary).toEqual([
					expect.objectContaining({ id: ordinary, attention: expect.any(Array) }),
				]);
				expect(report.legacy).toEqual([]);
				expect(report.unresolved).toEqual([]);
				expect(reads.sort()).toEqual(
					[
						`warren runs --parent ${parent} --json`,
						...[first, ordinary, latest].map((id) => `warren show ${id} --json`),
						`gatereeve warren status ${WF} --ledger-root ${dir} --json`,
					].sort(),
				);
			}
			const { report, reads } = await recover(
				dir,
				parent,
				["--legacy", LEGACY, "--legacy", LEGACY, "--legacy", OTHER],
				s.base,
				1,
			);
			expect(report.legacy).toEqual([
				expect.objectContaining({ workflowId: LEGACY, runId: legacy }),
			]);
			expect(report.workflows).toHaveLength(1);
			expect(report.unresolved).toEqual([expect.objectContaining({ workflowId: OTHER })]);
			expect(JSON.stringify(report)).not.toContain(unrelated);
			expect(reads.filter((line) => line.startsWith("gatereeve")).sort()).toEqual(
				[WF, LEGACY, OTHER]
					.map((id) => `gatereeve warren status ${id} --ledger-root ${dir} --json`)
					.sort(),
			);
			expect(s.providerCalls.filter((c) => c.method === "POST")).toHaveLength(before);
		} finally {
			await s.stop();
		}
	}, 60000);
});

describe("recovery uncertainty", () => {
	test("keeps ordinary attention through ledger outages and conflicting or missing associations", async () => {
		const { dir, detail, ledger } = snapshotFixture();
		for (const record of invalidStatuses(ledger, OTHER, RUN, NORMAL)) {
			if (record !== undefined)
				writeFileSync(join(dir, WF), typeof record === "string" ? record : JSON.stringify(record));
			const { report } = await recover(dir, PARENT, [], undefined, 1);
			expect(report.ordinary).toEqual([
				{
					id: NORMAL,
					state: "failed",
					attention: ["failed"],
					failureReason: "crashed",
					prUrl: null,
				},
			]);
			expect(report.workflows).toEqual([]);
			expect(report.unresolved).toEqual([
				expect.objectContaining({
					workflowId: WF,
					reason: expect.any(String),
					action: expect.stringContaining("Refresh"),
				}),
			]);
		}
		for (const fields of [
			{ workflowId: null },
			{ workflowId: undefined },
			{ coordinatorId: null },
			{ id: NORMAL },
			{ deliveryMode: undefined },
		]) {
			stub(dir, "show", { ...detail, ...fields }, RUN);
			const { report, reads } = await recover(dir, PARENT, [], undefined, 1);
			expect(report.unresolved[0].runId).toBe(RUN);
			expect(reads.some((line) => line.startsWith("gatereeve"))).toBe(false);
		}
	}, 15000);

	test("withholds answered, superseded, incomplete, mismatched and escalated decisions", async () => {
		const { dir, ledger } = snapshotFixture();
		const park = ledger.lifecycle.parks.at(-1);
		const admissionId = "wrong";
		for (const patch of [
			{ closed: { reason: "superseded" } },
			{ answer: { optionId: "retry" } },
			{ effect: {} },
			{ record: null },
			{ replacements: 2 },
			{ admissionId },
			{ record: { ...park?.record, admissionId } },
			{ record: { ...park?.record, context: { ...park?.record.context, admissionId } } },
			{ record: { ...park?.record, replacements: 0 } },
			{ record: { ...park?.record, workflowId: OTHER } },
			{
				record: {
					...park?.record,
					context: { workflowId: OTHER, runId: RUN, checkpointId: CHECKPOINT },
				},
			},
			{ record: { ...park?.record, recommended: { option: "missing", reason: "bad" } } },
			{ needsT3: true },
		]) {
			writeFileSync(
				join(dir, WF),
				JSON.stringify({
					...ledger,
					lifecycle: { ...ledger.lifecycle, parks: [{ ...park, ...patch }] },
				}),
			);
			const { report } = await recover(dir, PARENT, [], undefined, 1);
			expect(report.unresolved[0].workflowId).toBe(WF);
			expect(JSON.stringify(report)).not.toContain(DECISION.question);
			if ("needsT3" in patch) expect(report.unresolved[0].reason).toContain("manual attention");
		}
	}, 15000);

	for (const active of [RUN, null]) {
		const phase = active ? "running" : "not-ready";
		test(`keeps ${phase} work unresolved without explicit park history`, async () => {
			const { dir, ledger, snapshot } = snapshotFixture();
			stub(dir, "runs", {
				...snapshot,
				total: 1,
				needsAttention: 0,
				cursor: encodeCursor(["0".repeat(16)]),
				runs: [{ id: RUN, projectId: PROJECT, attention: [] }],
			});
			const record = neverParked(ledger, active);
			expect(Object.hasOwn(record.lifecycle, "parks")).toBe(false);
			writeFileSync(join(dir, WF), JSON.stringify(record));
			const { report, reads } = await recover(dir, PARENT, [], undefined, 1);
			expect(report.workflows).toEqual([]);
			expect(report.unresolved).toEqual([
				expect.objectContaining({
					workflowId: WF,
					runId: RUN,
					status: phase,
					reason: expect.stringContaining("park history"),
					action: expect.stringContaining("Refresh"),
				}),
			]);
			expect(reads).toEqual([
				`warren runs --parent ${PARENT} --json`,
				`warren show ${RUN} --json`,
				`gatereeve warren status ${WF} --ledger-root ${dir} --json`,
			]);
		});

		test(`accepts explicit empty park history on ${phase} work`, async () => {
			const { dir, ledger } = snapshotFixture();
			const record = neverParked(ledger, active);
			writeFileSync(
				join(dir, WF),
				JSON.stringify({ ...record, lifecycle: { ...record.lifecycle, parks: [] } }),
			);
			const { report } = await recover(dir, PARENT);
			expect(report.unresolved).toEqual([]);
			expect(report.workflows).toEqual([
				{ workflowId: WF, runId: RUN, status: phase, decision: null, prUrl: null },
			]);
		});
	}

	test("refuses an explicitly empty park list when the workflow is parked", async () => {
		const { dir, ledger } = snapshotFixture();
		ledger.lifecycle.parks = [];
		writeFileSync(join(dir, WF), JSON.stringify(ledger));
		const { report } = await recover(dir, PARENT, [], undefined, 1);
		expect(report.workflows).toEqual([]);
		expect(report.unresolved[0].reason).toContain("without a current decision");
	});

	test("keeps an unclosed escalation visible when a later park is present", async () => {
		const { dir, ledger } = snapshotFixture();
		const [prior, current] = ledger.lifecycle.parks;
		const parks = [{ ...prior, needsT3: true, closed: null }, current];
		writeFileSync(
			join(dir, WF),
			JSON.stringify({ ...ledger, lifecycle: { ...ledger.lifecycle, parks } }),
		);
		const { report } = await recover(dir, PARENT, [], undefined, 1);
		expect(report.unresolved[0].reason).toContain("manual attention");
		expect(report.workflows).toEqual([]);
	});

	test("flags a current escalation even when status no longer says parked", async () => {
		const { dir, ledger } = snapshotFixture();
		ledger.workflow.status = "not-ready";
		const park = ledger.lifecycle.parks.at(-1);
		if (!park) throw new Error("missing fixture park");
		park.needsT3 = true;
		for (const parks of [
			[park],
			park,
			null,
			[null],
			[{}],
			[park, null],
			[{ ...park, closed: "bad" }],
			[{ ...park, answer: { optionId: "absent" } }],
			[{ ...park, effect: {} }],
			[{ ...park, closed: {} }],
			...["not-a-timestamp 1", "2026-02-30T12:34:56.000Z", "2026-01-01", "bad"].map((at) => [
				{ ...park, closed: { reason: "superseded", at } },
			]),
		]) {
			writeFileSync(
				join(dir, WF),
				JSON.stringify({ ...ledger, lifecycle: { ...ledger.lifecycle, parks } }),
			);
			const { report } = await recover(dir, PARENT, [], undefined, 1);
			expect(report.workflows).toEqual([]);
			expect(report.unresolved[0].reason).toContain("manual attention");
			expect(JSON.stringify(report)).not.toContain(DECISION.question);
		}
	});

	test("recognizes an explicit escalation closure in the ledger timestamp format", async () => {
		const { dir, ledger } = snapshotFixture();
		const park = ledger.lifecycle.parks.at(-1);
		const closed = { reason: "resolved elsewhere", at: "2028-02-29T12:34:56.000Z" };
		const lifecycle = { ...ledger.lifecycle, parks: [{ ...park, needsT3: true, closed }] };
		ledger.workflow.status = "not-ready";
		writeFileSync(join(dir, WF), JSON.stringify({ ...ledger, lifecycle }));
		const { report } = await recover(dir, PARENT);
		expect(report.workflows[0].decision).toBeNull();
		expect(report.unresolved).toEqual([]);
	});

	test("uses ledger status over historical parks and worker attention", async () => {
		const { dir, ledger } = snapshotFixture();
		writeFileSync(
			join(dir, WF),
			JSON.stringify({
				...ledger,
				lifecycle: { ...ledger.lifecycle, active: RUN },
				workflow: { runId: ledger.workflow.runId, status: "running" },
			}),
		);
		const { report } = await recover(dir, PARENT);
		expect(report.workflows).toEqual([
			{ workflowId: WF, runId: RUN, status: "running", prUrl: null, decision: null },
		]);
		expect(report.cursor).toBe(CURSOR);
	});

	test("refuses incomplete parent snapshots before consulting the ledger", async () => {
		const { dir } = snapshotFixture();
		stub(dir, "runs", {
			coordinatorId: PARENT,
			total: 2,
			cursor: "c1.partial",
			runs: [{ id: RUN }],
		});
		const { report, reads } = await recover(dir, PARENT, [], undefined, 1);
		expect(report.unresolved[0].coordinatorId).toBe(PARENT);
		expect(reads).toHaveLength(1);
	});

	const disputedId = "run_000000000003";
	for (const [shape, patch] of Object.entries(disputedReferences(WF, disputedId))) {
		test(`withholds a legacy decision disputed inside a malformed ${shape} reference`, async () => {
			const { dir, detail, ledger } = snapshotFixture();
			const id = disputedId;
			stub(dir, "show", { ...detail, id, coordinatorId: null, workflowId: null }, id);
			writeFileSync(join(dir, LEGACY), JSON.stringify(status(LEGACY, undefined, [id], PROJECT)));
			writeFileSync(
				join(dir, WF),
				JSON.stringify({ ...ledger, lifecycle: { ...ledger.lifecycle, ...patch } }),
			);
			const { report, reads } = await recover(dir, PARENT, ["--legacy", LEGACY], undefined, 1);
			expect(report.legacy).toEqual([]);
			expect(report.workflows).toEqual([]);
			expect(
				report.unresolved.map((entry: { workflowId: string }) => entry.workflowId).sort(),
			).toEqual([WF, LEGACY]);
			expect(report.ordinary[0].id).toBe(NORMAL);
			expect(reads.filter((line) => line.startsWith("gatereeve"))).toHaveLength(2);
		});
	}

	test("ignores run IDs inside question and authority data during conflict checks", async () => {
		const { dir, detail, ledger } = snapshotFixture();
		const id = disputedId;
		stub(dir, "show", { ...detail, id, coordinatorId: null, workflowId: null }, id);
		writeFileSync(join(dir, LEGACY), JSON.stringify(status(LEGACY, undefined, [id], PROJECT)));
		const ref = { runId: id };
		const record = { question: ref, options: [{ ...ref, authorizes: ref }], authority: ref };
		const lifecycle = { ...ledger.lifecycle, parks: [{ record }] };
		writeFileSync(join(dir, WF), JSON.stringify({ ...ledger, lifecycle }));
		const { report } = await recover(dir, PARENT, ["--legacy", LEGACY], undefined, 1);
		expect(report.legacy[0].runId).toBe(id);
		expect(report.unresolved).toEqual([expect.objectContaining({ workflowId: WF })]);
	});

	test("withholds disputed legacy runs even if the other history is unresolved or tagged", async () => {
		const { dir, detail, ledger } = snapshotFixture();
		const id = "run_000000000003";
		stub(dir, "show", { ...detail, id, coordinatorId: null, workflowId: null }, id);
		writeFileSync(join(dir, LEGACY), JSON.stringify(status(LEGACY, undefined, [id], PROJECT)));
		const other = status(OTHER, undefined, [id], PROJECT);
		const noCheckpoint = {
			...other,
			lifecycle: { ...other.lifecycle, checkpoint: null },
			workflow: null,
		};
		for (const conflict of [
			other,
			noCheckpoint,
			status(WF, PARENT, [RUN, id], PROJECT),
			...conflicts(ledger, id),
		]) {
			const tagged = conflict.admission.workflowId === WF;
			writeFileSync(join(dir, WF), JSON.stringify(tagged ? conflict : ledger));
			writeFileSync(join(dir, OTHER), JSON.stringify(conflict));
			const extra = tagged ? [] : ["--legacy", OTHER];
			const { report } = await recover(dir, PARENT, ["--legacy", LEGACY, ...extra], undefined, 1);
			expect(report.legacy).toEqual([]);
			expect(report.workflows).toHaveLength(tagged ? 0 : 1);
			expect(report.unresolved).toHaveLength(2);
		}
	});

	test("refuses an unsupported failure reason and contradictory attention total", async () => {
		const { dir, snapshot, ledger } = snapshotFixture();
		writeFileSync(join(dir, WF), JSON.stringify(ledger));
		const [worker, ordinary] = snapshot.runs;
		stub(dir, "runs", { ...snapshot, runs: [worker, { ...ordinary, failureReason: "PRIVATE" }] });
		expect((await recover(dir, PARENT, [], undefined, 1)).report.ordinary).toEqual([]);
		stub(dir, "runs", {
			...snapshot,
			needsAttention: 1,
			total: 1,
			cursor: encodeCursor(["0".repeat(16)]),
			runs: [{ ...ordinary, state: "running", failureReason: null, attention: [] }],
		});
		expect((await recover(dir, PARENT, [], undefined, 1)).report.unresolved[0].coordinatorId).toBe(
			PARENT,
		);
	});

	test("refuses legacy recovery for a run in the parent snapshot despite conflicting detail", async () => {
		const { dir, detail } = snapshotFixture();
		stub(dir, "show", { ...detail, coordinatorId: null, workflowId: null }, RUN);
		writeFileSync(join(dir, LEGACY), JSON.stringify(status(LEGACY, undefined, [RUN], PROJECT)));
		const { report } = await recover(dir, PARENT, ["--legacy", LEGACY], undefined, 1);
		expect(report.legacy).toEqual([]);
		expect(report.unresolved).toHaveLength(2);
	});

	test("reports project, attention and cursor mismatches", async () => {
		const { dir, snapshot, ledger } = snapshotFixture();
		writeFileSync(join(dir, WF), JSON.stringify(ledger));
		const [worker, ordinary] = snapshot.runs;
		stub(dir, "runs", {
			...snapshot,
			runs: [{ ...worker, projectId: "prj_000000000002" }, ordinary],
		});
		expect((await recover(dir, PARENT, [], undefined, 1)).report.workflows).toEqual([]);
		for (const patch of [{ attention: [] }, { attention: ["unknown"] }, { state: "unknown" }]) {
			stub(dir, "runs", { ...snapshot, runs: [worker, { ...ordinary, ...patch }] });
			expect((await recover(dir, PARENT, [], undefined, 1)).report.ordinary).toEqual([]);
		}
		stub(dir, "runs", { ...snapshot, cursor: "c1.resume" });
		expect((await recover(dir, PARENT, [], undefined, 1)).report.cursor).toBeUndefined();
	});

	test("checks legacy null tags against Warren and rejects a tagged worker", async () => {
		const { dir, detail } = snapshotFixture();
		const id = "run_000000000003";
		writeFileSync(join(dir, WF), JSON.stringify(status(WF, PARENT, [RUN], PROJECT)));
		writeFileSync(join(dir, LEGACY), JSON.stringify(status(LEGACY, undefined, [id], PROJECT)));
		for (const coordinatorId of [null, "crd_000000000002"]) {
			stub(dir, "show", { ...detail, id, coordinatorId, workflowId: null }, id);
			const { report } = await recover(
				dir,
				PARENT,
				["--legacy", LEGACY],
				undefined,
				coordinatorId ? 1 : 0,
			);
			expect(report.legacy).toHaveLength(coordinatorId ? 0 : 1);
			expect(report.workflows).toHaveLength(1);
		}
	});
});
