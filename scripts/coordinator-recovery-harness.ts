import { afterEach, expect } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { encodeCursor } from "../src/coordinators/cursor.ts";
import { COORDINATOR_TEST_TOKEN } from "../src/server/handlers/coordinators.test-helpers.ts";
import { SOURCE_SKILL } from "./coordinator-plugin-packages.ts";
import { CHECKPOINT, status } from "./coordinator-recovery-fixture.ts";

const ROOT = resolve(import.meta.dir, "..");
const HELPER = join(ROOT, SOURCE_SKILL, "scripts/recover.mjs");
const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export function stub(dir: string, command: string, data: unknown, file = command) {
	writeFileSync(
		join(dir, file),
		JSON.stringify({ schema: "warren.cli/v1", command, type: "result", data }),
	);
}

export function fixture(warren: string) {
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

export async function recover(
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

// GateReeve 11d7fc3f initializes the lifecycle without parks. warrenRecordedStatus
// forwards the lifecycle unchanged, including after a workload has ended.
export function neverParked(ledger: ReturnType<typeof status>, active: string | null) {
	const { parks: _parks, ...state } = ledger.lifecycle;
	const lifecycle = {
		...state,
		schemaVersion: 1,
		phase: active ? "running" : "workload-ended",
		revision: active ? 3 : 4,
		active,
		blocker: null,
		continuations: 0,
		workloads: state.workloads.map((worker) => ({
			...worker,
			requestId: "fixture",
			continuation: false,
			execution: active ? "active" : "succeeded",
		})),
	};
	const workflow = {
		runId: ledger.workflow.runId,
		phase: "IMPLEMENTING",
		eventCount: 1,
		candidate: null,
		localSlices: 0,
		recordedReadiness: null,
		latestHostedCi: null,
		latestHostedSet: null,
		pullRequest: null,
		handback: null,
		status: active ? "running" : "not-ready",
	};
	return { admission: ledger.admission, lifecycle, correlation: [], workflow };
}

export function disputedReferences(workflowId: string, runId: string) {
	const record = { context: { workflowId, runId, checkpointId: CHECKPOINT } };
	return {
		active: { active: { runId } },
		mixedActive: { active: { runId: RUN, held: [{ runId }] } },
		mixedRecord: { parks: [{ record: { runId: RUN, held: [record] } }] },
		nullContext: { parks: [{ record: { context: null, held: [record] } }] },
		array: { parks: [{ record: [record] }] },
		keyed: { parks: [{ record: { held: record } }] },
		nested: { parks: [{ record: { held: [{ context: [{ runId }] }] } }] },
	};
}

export const WF = `wf-${"a".repeat(32)}`;
export const PARENT = "crd_000000000001";
export const RUN = "run_000000000001";
export const NORMAL = "run_000000000002";
export const PROJECT = "prj_000000000001";

export const CURSOR = encodeCursor(["0".repeat(16), "1".repeat(16)]);
export function snapshotFixture() {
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
