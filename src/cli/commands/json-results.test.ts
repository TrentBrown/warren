import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunEvent, WarrenClient } from "../../client/index.ts";
import { openDatabase } from "../../db/client.ts";
import type { CliContext } from "../output.ts";
import { runCancel } from "./cancel.ts";
import { runScrubEvents } from "./db-scrub-events.ts";
import { emitDoctorReport } from "./doctor.ts";
import { runLogin } from "./login.ts";
import { runPlanCancel, runPlanRun } from "./plan-run.ts";
import { runPlanList, runPlanStatus } from "./plan-status.ts";
import { runProjects } from "./projects.ts";
import { runWait } from "./wait.ts";

/**
 * warren#22: the success-path records of the commands whose json output is
 * not covered by their own suites. Each run prints one record per line, all
 * warren.cli/v1, ending with the terminal record the contract names.
 */

function capture(command: string, env: Record<string, string> = {}) {
	const out: string[] = [];
	const context: CliContext = {
		env,
		stdio: { stdout: { write: (c) => out.push(c) }, stderr: { write: () => undefined } },
		spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
		output: "json",
		command,
	};
	const records = (): Array<Record<string, unknown>> => {
		const all = out
			.join("")
			.trimEnd()
			.split("\n")
			.filter(Boolean)
			.map((l) => JSON.parse(l) as Record<string, unknown>);
		for (const r of all) expect(r).toMatchObject({ schema: "warren.cli/v1", command });
		expect(all.filter((r) => r.type === "result" || r.type === "error")).toHaveLength(1);
		return all;
	};
	return { context, records };
}

const planRun = { id: "plnr_1", state: "running" };
const child = { planRunId: "plnr_1", issueId: "w-1", runId: "run-a" };

function ev(runId: string, id: number, seq: number): RunEvent {
	return { id, runId, seq, ts: "t", kind: "text", stream: "stdout", payload: {} };
}

const client = {
	probe: async () => undefined,
	listProjects: async () => ({
		projects: [
			{ id: "prj_1", gitUrl: "https://github.com/a/b", defaultBranch: "main", localPath: "/x" },
		],
	}),
	getPlanRun: async () => ({
		planRun: { ...planRun, state: "succeeded" },
		children: [child],
		runs: [],
	}),
	listPlanRuns: async () => ({ planRuns: [planRun] }),
	cancelPlanRun: async () => ({ planRun, cancelledChild: null, alreadyTerminal: true }),
	cancelRun: async () => ({ state: "cancelled", alreadyTerminal: false, sandboxRun: null }),
	waitForRun: async () => ({
		id: "run-1",
		state: "failed",
		failureReason: "agent_error",
		prUrl: null,
		costUsd: 0,
		startedAt: null,
		endedAt: null,
	}),
	createPlanRun: async () => ({ planRun, children: [child] }),
	streamPlanRunEvents: () =>
		(async function* () {
			yield ev("run-a", 10, 1);
			yield ev("run-b", 11, 1);
			yield ev("run-a", 12, 2);
		})(),
} as unknown as WarrenClient;

describe("one-shot json results (warren#22)", () => {
	test("projects returns {projects}", async () => {
		const { context, records } = capture("projects");
		expect((await runProjects(context, { client })).exitCode).toBe(0);
		expect(records()[0]?.data).toEqual({
			projects: [{ id: "prj_1", gitUrl: "https://github.com/a/b", defaultBranch: "main" }],
		});
	});

	test("doctor reports a failed check as a result with exit 1", () => {
		const { context, records } = capture("doctor");
		const checks = [
			{ name: "server_reachable", ok: true, message: "ok" },
			{ name: "auth_valid", ok: false, message: "401" },
		];
		expect(emitDoctorReport(context, checks).exitCode).toBe(1);
		expect(records()).toEqual([
			expect.objectContaining({ type: "result", data: { ok: false, checks } }),
		]);
	});

	test("wait reports a failed run as a result with exit 1", async () => {
		const { context, records } = capture("wait");
		expect((await runWait(context, { client }, { runId: "run-1" })).exitCode).toBe(1);
		expect(records()[0]).toMatchObject({ type: "result", data: { id: "run-1", state: "failed" } });
	});

	test("cancel returns the cancel response", async () => {
		const { context, records } = capture("cancel");
		await runCancel(context, { client }, { runId: "run-1" });
		expect(records()[0]?.data).toEqual({
			state: "cancelled",
			alreadyTerminal: false,
			sandboxRun: null,
		});
	});

	test("plan status, plan list and plan cancel return one result each", async () => {
		const status = capture("plan status");
		await runPlanStatus(status.context, { client }, { planRunId: "plnr_1", output: "json" });
		expect(status.records()[0]?.data).toMatchObject({
			planRun: { id: "plnr_1" },
			children: [child],
		});
		const list = capture("plan list");
		await runPlanList(list.context, { client }, { output: "json" });
		expect(list.records()[0]?.data).toEqual({ planRuns: [planRun] });
		const cancel = capture("plan cancel");
		await runPlanCancel(cancel.context, { client }, { planRunId: "plnr_1", output: "json" });
		expect(cancel.records()[0]?.data).toEqual({
			planRun,
			cancelledChild: null,
			alreadyTerminal: true,
		});
	});

	test("login returns the verified identity", async () => {
		const { context, records } = capture("login");
		await runLogin(
			context,
			{
				resolveConfig: () => ({ baseUrl: "http://w" }),
				makeClient: () =>
					({ whoami: async () => ({ identity: "operator", capabilities: [] }) }) as never,
				readTokenFromStdin: async () => "",
				saveConfig: () => "/home/op/.warren/client.json",
			},
			{ url: "http://w", token: "tok-123" },
		);
		expect(records()[0]?.data).toMatchObject({ ok: true, identity: "operator", tokenLength: 7 });
	});
});

describe("plan run --json (warren#22)", () => {
	test("emits dispatched progress, per-child cursor events, then the terminal result", async () => {
		const { context, records } = capture("plan run");
		const res = await runPlanRun(
			context,
			{ client },
			{ planId: "pl-1", project: "prj_1", agent: "a", follow: true, output: "json" },
		);
		expect(res.exitCode).toBe(0);
		const all = records();
		expect(all.map((r) => r.stage ?? r.type)).toEqual([
			"dispatched",
			"event",
			"event",
			"event",
			"result",
		]);
		// Cursors are per child run: run-a's second event extends run-a's cursor only.
		expect(all.slice(1, 4).map((r) => [r.runId, r.cursor])).toEqual([
			["run-a", "1:10"],
			["run-b", "1:11"],
			["run-a", "2:10-1.12"],
		]);
		expect(all[4]?.data).toEqual({ planRunId: "plnr_1", state: "succeeded" });
	});

	test("--no-follow returns the dispatch as the result", async () => {
		const { context, records } = capture("plan run");
		await runPlanRun(
			context,
			{ client },
			{ planId: "pl-1", project: "prj_1", agent: "a", follow: false, output: "json" },
		);
		expect(records()).toEqual([
			expect.objectContaining({ type: "result", data: { planRun, children: [child] } }),
		]);
	});
});

describe("db scrub-events --json (warren#22)", () => {
	test("emits start and batch progress, then the done document as the result", async () => {
		const dir = mkdtempSync(join(tmpdir(), "warren-scrub-json-"));
		try {
			const path = join(dir, "warren.db");
			const db = await openDatabase({ path });
			await db.close();
			const { context, records } = capture("db scrub-events", { WARREN_DB_PATH: path });
			const res = await runScrubEvents(context, { dryRun: true }, { sleep: async () => {} });
			expect(res.exitCode).toBe(0);
			const all = records();
			expect(all[0]).toMatchObject({ type: "progress", stage: "start", data: { dryRun: true } });
			expect(all.at(-1)).toMatchObject({ type: "result", data: { ok: true, dryRun: true } });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
