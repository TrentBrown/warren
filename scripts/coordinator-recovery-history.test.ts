import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeCursor } from "../src/coordinators/cursor.ts";
import { DECISION, PR, status } from "./coordinator-recovery-fixture.ts";
import {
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

const OTHER_RUN = "run_000000000003";
const LEGACY = `wf-${"c".repeat(32)}`;

const withheld = [
	{ state: "earlier escalation", index: 0, patch: { needsT3: true }, warning: "manual attention" },
	{ state: "current escalation", index: 1, patch: { needsT3: true }, warning: "manual attention" },
	{ state: "answer", index: 1, patch: { answer: { optionId: "retry" } }, warning: "answered" },
	{ state: "closure", index: 1, patch: { closed: { reason: "closed" } }, warning: "closed" },
	{ state: "effect", index: 1, patch: { effect: {} }, warning: "reconciliation" },
];
for (const { state, index, patch, warning } of withheld) {
	test(`keeps the verified replacement visible after a recorded ${state}`, async () => {
		const { dir, snapshot, detail } = snapshotFixture();
		stub(dir, "runs", {
			...snapshot,
			total: 3,
			cursor: encodeCursor(["0".repeat(16), "1".repeat(16), "2".repeat(16)]),
			runs: [...snapshot.runs, { id: OTHER_RUN, projectId: PROJECT, attention: [] }],
		});
		stub(dir, "show", { ...detail, id: OTHER_RUN }, OTHER_RUN);
		const ledger = status(WF, PARENT, [RUN, OTHER_RUN], PROJECT);
		const parks = ledger.lifecycle.parks.map((park, i) =>
			i === index ? { ...park, closed: null, ...patch } : park,
		);
		writeFileSync(
			join(dir, WF),
			JSON.stringify({ ...ledger, lifecycle: { ...ledger.lifecycle, parks } }),
		);
		const { report, reads } = await recover(dir, PARENT, [], undefined, 1);
		expect(report.workflows).toEqual([]);
		expect(report.unresolved).toEqual([
			{
				workflowId: WF,
				runId: OTHER_RUN,
				status: "parked",
				prUrl: PR,
				legacy: false,
				reason: expect.stringContaining(warning),
				action: expect.stringContaining("Refresh"),
			},
		]);
		expect(report.ordinary[0].id).toBe(NORMAL);
		expect(reads.filter((line) => line.startsWith("gatereeve"))).toHaveLength(1);
	});
}

function withLegacy() {
	const { dir, detail, ledger } = snapshotFixture();
	const run = { ...detail, id: OTHER_RUN, coordinatorId: null, workflowId: null };
	stub(dir, "show", run, OTHER_RUN);
	const legacy = status(LEGACY, undefined, [OTHER_RUN], PROJECT);
	writeFileSync(join(dir, LEGACY), JSON.stringify(legacy));
	return { dir, ledger, legacy };
}

test("keeps a verified legacy escalation separate and rejects an invalid link", async () => {
	const { dir, ledger, legacy } = withLegacy();
	writeFileSync(join(dir, WF), JSON.stringify(ledger));
	const current = legacy.lifecycle.parks.at(-1);
	if (!current) throw new Error("Expected a current park");
	current.needsT3 = true;
	const file = join(dir, LEGACY);
	writeFileSync(file, JSON.stringify(legacy));
	const args = ["--legacy", LEGACY];
	const { report } = await recover(dir, PARENT, args, undefined, 1);
	expect(report.workflows[0].decision).toEqual(DECISION);
	expect(report.legacy).toEqual([]);
	expect(report.unresolved).toEqual([
		{
			workflowId: LEGACY,
			runId: OTHER_RUN,
			legacy: true,
			status: "parked",
			prUrl: PR,
			reason: expect.stringContaining("manual attention"),
			action: expect.stringContaining("Refresh"),
		},
	]);

	legacy.workflow.pullRequest.url = "https://PRIVATE@example.com/pr";
	writeFileSync(file, JSON.stringify(legacy));
	const rejected = await recover(dir, PARENT, args, undefined, 1);
	expect(rejected.report.unresolved[0].reason).toContain("Invalid PR URL");
	expect(rejected.report.unresolved[0].reason).toContain("manual attention");
	expect(rejected.report.unresolved[0]).not.toHaveProperty("prUrl");
	expect(rejected.report.unresolved[0]).not.toHaveProperty("decision");
});

test("retains the escalation warning alongside later validation failures", async () => {
	const { dir, ledger } = snapshotFixture();
	const { workflow, lifecycle } = ledger;
	const park = lifecycle.parks.at(-1);
	if (!park) throw new Error("Expected a current park");
	park.needsT3 = true;
	for (const [reason, record] of [
		["Invalid PR URL", { ...ledger, workflow: { ...workflow, pullRequest: { url: "PRIVATE" } } }],
		[
			"workload counts differ",
			{
				...ledger,
				lifecycle: { ...lifecycle, workloads: [...lifecycle.workloads, { runId: OTHER_RUN }] },
			},
		],
		["Pending dispatch", { ...ledger, lifecycle: { ...lifecycle, pending: {} } }],
		["Conflicting retained", { ...ledger, workflow: { ...workflow, runId: "wrong" } }],
	] as const) {
		writeFileSync(join(dir, WF), JSON.stringify(record));
		const { report } = await recover(dir, PARENT, [], undefined, 1);
		expect(report.unresolved).toHaveLength(1);
		const row = report.unresolved[0];
		expect(row.reason).toContain(reason);
		expect(row.reason).toContain("manual attention");
		expect(row).not.toHaveProperty("prUrl");
		expect(row).not.toHaveProperty("decision");
		expect(report.workflows).toEqual([]);
	}
});

test("withholds disputed details without losing the manual warning after a cross-check", async () => {
	const { dir, ledger, legacy } = withLegacy();
	const current = legacy.lifecycle.parks.at(-1);
	if (!current) throw new Error("Expected a current park");
	current.needsT3 = true;
	writeFileSync(join(dir, LEGACY), JSON.stringify(legacy));
	const conflict = { ...ledger, lifecycle: { ...ledger.lifecycle, active: OTHER_RUN } };
	writeFileSync(join(dir, WF), JSON.stringify(conflict));
	const { report } = await recover(dir, PARENT, ["--legacy", LEGACY], undefined, 1);
	const row = report.unresolved.find(
		(entry: { workflowId: string }) => entry.workflowId === LEGACY,
	);
	expect(row.reason).toContain("Conflicting workload histories");
	expect(row.reason).toContain("manual attention");
	expect(row).not.toHaveProperty("runId");
	expect(row).not.toHaveProperty("prUrl");
	expect(report.legacy).toEqual([]);
	expect(report.workflows).toEqual([]);
});

const disputed = { runId: OTHER_RUN };
const checkpoint = { writer: disputed };
const workflow = { handback: disputed };
const disputedStatus = status(WF, PARENT, [RUN, OTHER_RUN], PROJECT);
const envelopes = {
	array: [disputedStatus],
	keyed: { data: { status: disputedStatus } },
	mixed: { ...status(WF, PARENT, [RUN], PROJECT), held: [disputedStatus] },
	misplacedWorkloads: { workflow: { workloads: [disputed] } },
	misplacedParks: { workflow: { parks: disputedStatus.lifecycle.parks } },
	correlation: [{ correlation: [{ warrenRunId: OTHER_RUN }] }],
};
async function expectDispute(dir: string, record: unknown) {
	writeFileSync(join(dir, WF), JSON.stringify(record));
	const { report, reads } = await recover(dir, PARENT, ["--legacy", LEGACY], undefined, 1);
	expect(report.legacy).toEqual([]);
	expect(report.workflows).toEqual([]);
	expect(report.unresolved.map((row: { workflowId: string }) => row.workflowId).sort()).toEqual([
		WF,
		LEGACY,
	]);
	expect(JSON.stringify(report)).not.toContain(DECISION.question);
	expect(report.ordinary[0].id).toBe(NORMAL);
	expect(reads.filter((line) => line.startsWith("gatereeve"))).toHaveLength(2);
}

for (const [shape, record] of Object.entries(envelopes)) {
	test(`withholds a disputed legacy choice for the ${shape} status envelope`, async () => {
		await expectDispute(withLegacy().dir, record);
	});
}

test("ignores workload-shaped authority and question content outside the status history", async () => {
	const { dir, ledger } = withLegacy();
	const record = {
		...ledger,
		authority: disputedStatus,
		question: [disputedStatus],
		options: [disputedStatus],
	};
	writeFileSync(join(dir, WF), JSON.stringify(record));
	const { report } = await recover(dir, PARENT, ["--legacy", LEGACY]);
	expect(report.legacy[0].decision).toEqual(DECISION);
	expect(report.workflows[0].decision).toEqual(DECISION);
});

const wrapped = {
	arrayCheckpoint: { checkpoint: [checkpoint] },
	keyedCheckpoint: { checkpoint: { held: checkpoint } },
	arrayWorkflow: { workflow: [workflow] },
	keyedWorkflow: { workflow: { held: workflow } },
	arrayLifecycle: { lifecycle: [{ workloads: [disputed] }] },
	keyedLifecycle: { lifecycle: { held: { checkpoint: [checkpoint] } } },
	arrayActive: { active: [RUN, OTHER_RUN] },
	keyedActive: { active: { held: [OTHER_RUN] } },
	mixedCheckpoint: { checkpoint: { writer: { runId: RUN }, held: [checkpoint] } },
	mixedLifecycle: { lifecycle: { active: RUN, held: [{ active: [OTHER_RUN] }] } },
};
for (const [shape, patch] of Object.entries(wrapped)) {
	test(`withholds disputed legacy choices across a malformed ${shape}`, async () => {
		const { dir, ledger } = withLegacy();
		const record =
			"workflow" in patch || "lifecycle" in patch
				? { ...ledger, ...patch }
				: { ...ledger, lifecycle: { ...ledger.lifecycle, ...patch } };
		await expectDispute(dir, record);
	});
}

test("keeps retained workflow IDs and unrelated content out of workload claims", async () => {
	const { dir, ledger } = withLegacy();
	const content = { question: checkpoint, options: [workflow], authority: { active: OTHER_RUN } };
	const record = {
		...ledger,
		lifecycle: {
			...ledger.lifecycle,
			checkpoint: [{ ...disputed, ...content }],
			active: [content],
		},
		workflow: { held: { ...disputed, ...content } },
	};
	writeFileSync(join(dir, WF), JSON.stringify(record));
	const { report } = await recover(dir, PARENT, ["--legacy", LEGACY], undefined, 1);
	expect(report.legacy[0].decision).toEqual(DECISION);
	expect(report.unresolved).toEqual([expect.objectContaining({ workflowId: WF })]);
});

function references(ledger: ReturnType<typeof snapshotFixture>["ledger"], runId: string) {
	const { lifecycle } = ledger;
	const [prior, current] = lifecycle.parks;
	if (!prior || !current) throw new Error("Expected two fixture parks");
	const context = { ...prior.record.context, runId };
	return {
		correlation: { ...ledger, correlation: [{ workflowId: WF, warrenRunId: runId }] },
		writer: {
			...ledger,
			lifecycle: { ...lifecycle, checkpoint: { ...lifecycle.checkpoint, writer: { runId } } },
		},
		finalization: { ...ledger, lifecycle: { ...lifecycle, hostFinalization: { runId } } },
		prior: {
			...ledger,
			lifecycle: {
				...lifecycle,
				parks: [{ ...prior, record: { ...prior.record, context } }, current],
			},
		},
	};
}

for (const field of ["correlation", "writer", "finalization", "prior"] as const) {
	test(`withholds the current decision for a truncated ${field} run ID`, async () => {
		const { dir, ledger } = snapshotFixture();
		const file = join(dir, WF);
		writeFileSync(file, JSON.stringify(references(ledger, RUN)[field]));
		expect((await recover(dir, PARENT)).report.workflows[0].decision).toEqual(DECISION);

		writeFileSync(file, JSON.stringify(references(ledger, RUN.slice(0, -1))[field]));
		const { report } = await recover(dir, PARENT, [], undefined, 1);
		expect(report.workflows).toEqual([]);
		expect(report.unresolved).toEqual([expect.objectContaining({ workflowId: WF })]);
		expect(JSON.stringify(report)).not.toContain(DECISION.question);
		expect(report.ordinary[0].id).toBe(NORMAL);
	});
}

for (const status of ["recorded-ready-pr", "not-ready"]) {
	test(`retains a validated PR link on unresolved ${status} work without offering a decision`, async () => {
		const { dir, ledger } = snapshotFixture();
		const record = neverParked(ledger, null);
		const workflow = { ...record.workflow, status, pullRequest: { url: PR } };
		writeFileSync(join(dir, WF), JSON.stringify({ ...record, workflow }));
		const { report } = await recover(dir, PARENT, [], undefined, 1);
		expect(report.workflows).toEqual([]);
		expect(report.unresolved).toEqual([
			expect.objectContaining({
				workflowId: WF,
				runId: RUN,
				status,
				prUrl: PR,
				legacy: false,
				reason: expect.stringContaining("park history"),
			}),
		]);
		expect(report.unresolved[0]).not.toHaveProperty("decision");
	});
}

test("never copies a rejected PR link into an unresolved row", async () => {
	const { dir, ledger } = snapshotFixture();
	const record = neverParked(ledger, null);
	const workflow = { ...record.workflow, pullRequest: { url: "https://PRIVATE@example.com/pr" } };
	writeFileSync(join(dir, WF), JSON.stringify({ ...record, workflow }));
	const { report } = await recover(dir, PARENT, [], undefined, 1);
	expect(report.unresolved[0].reason).toContain("Invalid PR URL");
	expect(report.unresolved[0]).not.toHaveProperty("prUrl");
});
