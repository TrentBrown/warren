import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { encodeCursor } from "../src/coordinators/cursor.ts";
import {
	COORDINATOR_TEST_TOKEN,
	type CoordinatorServer,
	coordinatorAuth,
	dispatch,
	OPERATOR_HEADERS,
	startCoordinator,
	startCoordinatorServer,
} from "../src/server/handlers/coordinators.test-helpers.ts";
import { SOURCE_SKILL } from "./coordinator-plugin-packages.ts";
import {
	CHECKPOINT,
	DECISION,
	invalidStatuses,
	PR,
	status,
} from "./coordinator-recovery-fixture.ts";

const ROOT = resolve(import.meta.dir, "..");
const HELPER = join(ROOT, SOURCE_SKILL, "scripts/recover.mjs");
const WF = `wf-${"a".repeat(32)}`;
const OTHER = `wf-${"b".repeat(32)}`;
const LEGACY = `wf-${"c".repeat(32)}`;
const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(warren: string) {
	const dir = mkdtempSync(join(tmpdir(), "warren-recovery-"));
	dirs.push(dir);
	mkdirSync(join(dir, "warren-coordinator"));
	for (const [name, body] of Object.entries({
		warren,
		gatereeve: `
[ "$1 $2" = "warren status" ] && [ "$4" = "--ledger-root" ] && [ "$5" = "$HOME" ] && [ "$6" = "--json" ] || exit 2
cat "$HOME/$3"`,
	})) {
		writeFileSync(
			join(dir, name),
			`#!/bin/sh
echo "${name} $*" >> "$HOME/reads"
${body}
`,
			{ mode: 0o755 },
		);
	}
	return dir;
}

async function recover(
	dir: string,
	parent: string,
	extra: string[] = [],
	base = "http://127.0.0.1:1",
	code = 0,
) {
	writeFileSync(join(dir, "reads"), "");
	const proc = Bun.spawn(["node", HELPER, parent, "--ledger-root", dir, ...extra], {
		cwd: dir,
		env: {
			PATH: `${dir}:${process.env.PATH}`,
			HOME: dir,
			XDG_STATE_HOME: dir,
			WARREN_BASE_URL: base,
			WARREN_API_TOKEN: COORDINATOR_TEST_TOKEN,
			CLI: join(ROOT, "src/cli/main.ts"),
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, exit] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	expect(err).toBe("");
	expect(out).not.toContain("PRIVATE");
	expect(exit, out).toBe(code);
	const reads = readFileSync(join(dir, "reads"), "utf8").trim().split("\n");
	return { report: JSON.parse(out), reads };
}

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

const PARENT = "crd_000000000001";
const RUN = "run_000000000001";
const NORMAL = "run_000000000002";
const PROJECT = "prj_000000000001";

function stub(dir: string, command: string, data: unknown, file = command) {
	writeFileSync(
		join(dir, file),
		JSON.stringify({ schema: "warren.cli/v1", command, type: "result", data }),
	);
}

const CURSOR = encodeCursor(["0".repeat(16), "1".repeat(16)]);
function snapshotFixture() {
	const dir = fixture(
		'case "$1" in runs) cat "$HOME/runs";; show) cat "$HOME/$2";; *) exit 2;; esac',
	);
	const detail = {
		id: RUN,
		projectId: PROJECT,
		coordinatorId: PARENT,
		workflowId: WF,
		deliveryMode: "governed",
		prompt: "PRIVATE",
	};
	const snapshot = {
		coordinatorId: PARENT,
		total: 2,
		cursor: CURSOR,
		needsAttention: 2,
		runs: [
			{ id: RUN, projectId: PROJECT, attention: ["question"] },
			{
				id: NORMAL,
				projectId: PROJECT,
				state: "failed",
				attention: ["failed"],
				failureReason: "crashed",
				prState: null,
				prUrl: null,
			},
		],
	};
	stub(dir, "runs", snapshot);
	stub(dir, "show", detail, RUN);
	stub(dir, "show", { ...detail, id: NORMAL, deliveryMode: "standard", workflowId: null }, NORMAL);
	const ledger = status(WF, PARENT, [RUN], PROJECT);
	return { dir, detail, ledger, snapshot };
}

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
		const { lifecycle } = ledger;
		const park = lifecycle.parks.at(-1);
		const context = { workflowId: WF, runId: id, checkpointId: CHECKPOINT };
		const disputed = { ...park, record: { ...park?.record, context } };
		for (const conflict of [
			other,
			noCheckpoint,
			status(WF, PARENT, [RUN, id], PROJECT),
			{ ...ledger, lifecycle: { ...lifecycle, active: id } },
			{ ...ledger, lifecycle: { ...lifecycle, parks: [disputed] } },
			{ ...ledger, lifecycle: { ...lifecycle, parks: { held: disputed } } },
			{ ...ledger, correlation: { event: { workflowId: WF, warrenRunId: id } } },
			{
				...ledger,
				lifecycle: {
					...lifecycle,
					parks: [
						{ ...lifecycle.parks[0], record: { ...lifecycle.parks[0]?.record, context } },
						park,
					],
				},
			},
			{
				...ledger,
				lifecycle: { ...lifecycle, checkpoint: { ...lifecycle.checkpoint, writer: { runId: id } } },
			},
			{ ...ledger, correlation: [{ workflowId: WF, warrenRunId: id }] },
			{ ...ledger, lifecycle: { ...lifecycle, hostFinalization: { runId: id } } },
			{
				...ledger,
				lifecycle: {
					...lifecycle,
					workloads: [
						{ ...lifecycle.workloads[0], delivery: { proof: { workflowId: WF, runId: id } } },
					],
				},
			},
			{ ...ledger, lifecycle: { ...lifecycle, handback: context } },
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
