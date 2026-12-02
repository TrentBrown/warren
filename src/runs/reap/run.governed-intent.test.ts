import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { FinalizeIntent } from "../../runtime/contract.ts";
import { reapRun } from "./index.ts";
import { seededArtifactResetPaths } from "./seed-reset.ts";
import {
	type Ctx,
	FAKE_REV_PARSE_SHA,
	fakeBurrowClient,
	fakeExec,
	fakeFs,
	makeBurrow,
	reapDeps,
	setup,
	stubForge,
} from "./test-helpers.ts";
import type { ReapExec } from "./types.ts";

/**
 * Governed delivery at the finalize seam (docs/design/governed-delivery.md):
 * - the exact intents reap builds;
 * - the handled failure paths that must withhold or fail closed;
 * - the PR context, which must describe the delivered commit, never a
 *   drifted HEAD.
 */

const BRANCH = makeBurrow().branch;
const SHA = FAKE_REV_PARSE_SHA;
const OTHER = "f".repeat(40);
const AUTO_OPEN = { enabled: true, token: "ghp_xyz", warrenBaseUrl: null } as const;

async function governedRun(ctx: Ctx): Promise<string> {
	const base = await ctx.repos.runs.require(ctx.runId);
	const run = await ctx.repos.runs.create({
		agentName: "refactor-bot",
		projectId: base.projectId ?? "",
		prompt: "p",
		renderedAgentJson: {},
		trigger: "manual",
		sandboxId: "bur_aaaaaaaaaaaa",
		sandboxRunId: "run_yyyyyyyyyyyy",
		deliveryMode: "governed",
	});
	await ctx.repos.runs.setBranch(run.id, BRANCH);
	await ctx.repos.runs.markRunning(run.id);
	return run.id;
}

async function authorize(ctx: Ctx, runId: string, extra: Record<string, unknown> = {}) {
	await ctx.repos.runs.setDeliveryAuthorization(runId, {
		commit: SHA,
		branch: BRANCH,
		openPr: false,
		authorizedAt: "2026-12-02T00:00:00.000Z",
		...extra,
	});
}

async function appendEvent(ctx: Ctx, runId: string, ev: Record<string, unknown>) {
	const seq = ((await ctx.repos.events.maxSeqForRun(runId)) ?? 0) + 1;
	await ctx.repos.events.append({
		runId,
		sandboxEventSeq: seq,
		ts: new Date().toISOString(),
		kind: String(ev.kind),
		stream: (ev.stream as "system" | "stdout") ?? "system",
		payload: ev.payload,
	});
}

interface ReapOpts {
	outcome?: "succeeded" | "failed";
	exec?: ReapExec;
	openPr?: boolean;
}

/** Reap `runId`, capturing every intent handed to `provider.finalize`. */
async function reap(ctx: Ctx, runId: string, opts: ReapOpts = {}) {
	const f = fakeFs();
	const recorded = fakeExec();
	const exec = opts.exec ?? recorded.exec;
	const deps = reapDeps(fakeBurrowClient(makeBurrow()), { fs: f.fs, exec });
	const intents: FinalizeIntent[] = [];
	const inner = deps.runtimeProvider.finalize.bind(deps.runtimeProvider);
	deps.runtimeProvider.finalize = (handle, intent) => {
		intents.push(intent);
		return inner(handle, intent);
	};
	const result = await reapRun({
		runId,
		outcome: opts.outcome ?? "succeeded",
		repos: ctx.repos,
		...deps,
		fs: f.fs,
		exec,
		...(opts.openPr === true ? { forge: stubForge(), autoOpenPr: AUTO_OPEN } : {}),
	});
	return { result, intents, calls: recorded.calls };
}

/** A fakeExec wrapper that rejects one git subcommand (as `ReapExec` rejects a non-zero exit). */
function rejecting(sub: string, extraArg?: string) {
	const base = fakeExec();
	const exec: ReapExec = {
		run: async (cmd, args, opts) => {
			if (cmd === "git" && args[0] === sub && (extraArg === undefined || args.includes(extraArg))) {
				base.calls.push({ cmd, args, cwd: opts.cwd });
				throw new Error(`git ${sub} failed`);
			}
			return base.exec.run(cmd, args, opts);
		},
	};
	return { exec, calls: base.calls };
}

describe("reap finalize intents", () => {
	let ctx: Ctx;

	beforeEach(async () => {
		ctx = await setup();
	});

	afterEach(async () => {
		await ctx.db.close();
	});

	test("a standard run's intent is exactly the pre-governed shape", async () => {
		const { intents } = await reap(ctx, ctx.runId);
		const run = await ctx.repos.runs.require(ctx.runId);
		expect(intents).toEqual([
			{
				branch: BRANCH,
				push: true,
				artifacts: ["mulch", "seeds", "plans"],
				commit: [],
				projectClonePathHint: ctx.projectPath,
				resetSeededPaths: seededArtifactResetPaths(run.renderedAgentJson),
				baseBranch: "main",
			},
		]);
		expect(intents[0]).not.toHaveProperty("delivery");
	});

	test("a governed intent carries no merges, commits or resets and push:false", async () => {
		const runId = await governedRun(ctx);
		await authorize(ctx, runId);
		const { intents } = await reap(ctx, runId);
		expect(intents).toEqual([
			{
				branch: BRANCH,
				push: false,
				artifacts: [],
				commit: [],
				delivery: { mode: "governed", commit: SHA },
				baseBranch: "main",
			},
		]);
	});

	test("an unauthorized governed intent carries no commit", async () => {
		const runId = await governedRun(ctx);
		const { intents } = await reap(ctx, runId);
		expect(intents[0]?.delivery).toEqual({ mode: "governed" });
		expect(intents[0]?.push).toBe(false);
	});
});

describe("governed reap failure paths", () => {
	let ctx: Ctx;
	let runId: string;

	beforeEach(async () => {
		ctx = await setup();
		runId = await governedRun(ctx);
	});

	afterEach(async () => {
		await ctx.db.close();
	});

	test("a spawn failure withholds with spawn_failed and pushes nothing", async () => {
		await authorize(ctx, runId);
		await appendEvent(ctx, runId, {
			kind: "error",
			payload: { message: 'Executable not found in $PATH: "docker"' },
		});
		const { result, intents, calls } = await reap(ctx, runId, { outcome: "failed" });
		expect(result.failureReason).toBe("spawn_failed");
		expect(intents).toEqual([]);
		expect(calls.some((c) => c.args[0] === "push")).toBe(false);
		expect((await ctx.repos.runs.require(runId)).deliveryResult).toMatchObject({
			outcome: "withheld",
			reason: "spawn_failed",
		});
	});

	test("a provider-error flip withholds an authorized commit as run_failed", async () => {
		await authorize(ctx, runId);
		await appendEvent(ctx, runId, {
			kind: "state_change",
			payload: { type: "agent_end", stopReason: "error", errorMessage: "overloaded_error" },
		});
		const { result, calls } = await reap(ctx, runId);
		expect(result.state).toBe("failed");
		expect(calls.some((c) => c.args[0] === "push")).toBe(false);
		expect((await ctx.repos.runs.require(runId)).deliveryResult).toMatchObject({
			outcome: "withheld",
			reason: "run_failed",
		});
	});

	test("an authorized commit the workspace lacks fails closed with no rescue push", async () => {
		await authorize(ctx, runId, { commit: OTHER });
		const { result, calls } = await reap(ctx, runId);
		expect(result.state).toBe("failed");
		expect(result.failureReason).toBe("finalize_failed");
		expect(calls.some((c) => c.args[0] === "push")).toBe(false);
		expect(result.salvageRescueRef).toBeNull();
		expect((await ctx.repos.runs.require(runId)).deliveryResult?.error).toContain(
			"is not a commit",
		);
	});

	test("a non-ancestor expected tip fails closed with no push at all", async () => {
		await authorize(ctx, runId, { expectedRemoteSha: OTHER });
		const r = rejecting("merge-base", "--is-ancestor");
		const { result } = await reap(ctx, runId, { exec: r.exec });
		expect(result.state).toBe("failed");
		expect(r.calls.some((c) => c.args[0] === "push")).toBe(false);
		expect((await ctx.repos.runs.require(runId)).deliveryResult?.error).toContain(
			"not an ancestor",
		);
	});
});

describe("governed PR context", () => {
	let ctx: Ctx;

	beforeEach(async () => {
		ctx = await setup();
	});

	afterEach(async () => {
		await ctx.db.close();
	});

	test("describes the delivered commit range, never the workspace HEAD", async () => {
		const runId = await governedRun(ctx);
		await authorize(ctx, runId, { openPr: true });
		const { result, calls } = await reap(ctx, runId, { openPr: true });
		expect(result.prUrl).not.toBeNull();
		const contextReads = calls.filter(
			(c) => c.args[0] === "log" || (c.args[0] === "diff" && c.args.includes("--stat")),
		);
		expect(contextReads.length).toBeGreaterThan(0);
		for (const c of contextReads) {
			expect(c.args.some((a) => a.endsWith("..HEAD") || a === "HEAD")).toBe(false);
			expect(c.args.some((a) => a.includes(SHA))).toBe(true);
		}
	});
});
