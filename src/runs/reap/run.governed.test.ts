import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Forge } from "../../forge/contract.ts";
import { REAP_DELIVERY_EVENTS } from "./governed-delivery.ts";
import { reapRun } from "./index.ts";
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

/**
 * Reap-level coverage for governed delivery (docs/design/governed-delivery.md):
 * a governed run pushes exactly the operator-authorized commit, only when the
 * run succeeded and was not cancelled, and every other case pushes nothing.
 * `fakeExec` resolves every `rev-parse` to {@link FAKE_REV_PARSE_SHA}, so that
 * SHA is the authorized commit the workspace "has".
 */

const BRANCH = makeBurrow().branch;
const SHA = FAKE_REV_PARSE_SHA;
const AUTO_OPEN = { enabled: true, token: "ghp_xyz", warrenBaseUrl: null } as const;

/** Create a governed run on the `setup()` project, pinned to the burrow's branch. */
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

async function authorize(
	ctx: Ctx,
	runId: string,
	over: { branch?: string; openPr?: boolean; expectedRemoteSha?: string | null } = {},
) {
	const stored = await ctx.repos.runs.setDeliveryAuthorization(runId, {
		commit: SHA,
		branch: over.branch ?? BRANCH,
		openPr: over.openPr ?? false,
		...(over.expectedRemoteSha !== undefined ? { expectedRemoteSha: over.expectedRemoteSha } : {}),
		authorizedAt: "2026-12-02T00:00:00.000Z",
	});
	expect(stored).not.toBeNull();
}

interface ReapOpts {
	outcome?: "succeeded" | "failed" | "cancelled";
	failPush?: string;
	forge?: Forge;
}

async function reap(ctx: Ctx, runId: string, opts: ReapOpts = {}) {
	const f = fakeFs();
	const e = fakeExec(opts.failPush !== undefined ? { failPush: opts.failPush } : {});
	const result = await reapRun({
		runId,
		outcome: opts.outcome ?? "succeeded",
		repos: ctx.repos,
		...reapDeps(fakeBurrowClient(makeBurrow()), { fs: f.fs, exec: e.exec }),
		fs: f.fs,
		exec: e.exec,
		...(opts.forge !== undefined ? { forge: opts.forge, autoOpenPr: AUTO_OPEN } : {}),
		prAutoMerge: { method: "squash", protectedPaths: [] },
	});
	const pushes = e.calls.filter((c) => c.cmd === "git" && c.args[0] === "push");
	const commits = e.calls.filter((c) => c.cmd === "git" && c.args[0] === "commit");
	return { result, pushes, commits };
}

function countingForge() {
	const counts = { open: 0, find: 0, arm: 0 };
	const inner = stubForge();
	const forge = stubForge({
		openPullRequest: (ref, req) => {
			counts.open++;
			return inner.openPullRequest(ref, req);
		},
		findPullRequest: (ref, q) => {
			counts.find++;
			return inner.findPullRequest(ref, q);
		},
		armAutoMerge: (ref, pr, o) => {
			counts.arm++;
			return inner.armAutoMerge(ref, pr, o);
		},
	});
	return { forge, counts };
}

async function deliveryEvents(ctx: Ctx, runId: string) {
	const events = await ctx.repos.events.listByRun(runId);
	return events.filter((ev) => ev.kind.startsWith("reap.delivery_"));
}

describe("reapRun governed delivery", () => {
	let ctx: Ctx;
	let runId: string;

	beforeEach(async () => {
		ctx = await setup();
		runId = await governedRun(ctx);
	});

	afterEach(async () => {
		await ctx.db.close();
	});

	test("delivers exactly the authorized commit to the pinned branch, never HEAD", async () => {
		await authorize(ctx, runId);
		const { result, pushes, commits } = await reap(ctx, runId);
		expect(result.state).toBe("succeeded");
		expect(pushes.map((p) => p.args)).toEqual([["push", "origin", `${SHA}:refs/heads/${BRANCH}`]]);
		expect(pushes.some((p) => p.args.some((a) => a.includes("HEAD")))).toBe(false);
		// No warren bookkeeping commit rides a governed delivery.
		expect(commits).toEqual([]);
		const row = await ctx.repos.runs.require(runId);
		expect(row.deliveryResult).toMatchObject({
			outcome: "delivered",
			commit: SHA,
			branch: BRANCH,
			tree: SHA,
			headAtFinalize: SHA,
			headMatchesCommit: true,
		});
		const events = await deliveryEvents(ctx, runId);
		expect(events.map((e) => e.kind)).toEqual([REAP_DELIVERY_EVENTS.delivered]);
		expect(result.branchPushed).toBe(true);
	});

	test("a pinned lease rides the push", async () => {
		await authorize(ctx, runId, { expectedRemoteSha: SHA });
		const { pushes } = await reap(ctx, runId);
		expect(pushes[0]?.args).toEqual([
			"push",
			`--force-with-lease=refs/heads/${BRANCH}:${SHA}`,
			"origin",
			`${SHA}:refs/heads/${BRANCH}`,
		]);
	});

	test("without an authorization nothing is pushed and the run stays succeeded", async () => {
		const { result, pushes } = await reap(ctx, runId);
		expect(pushes).toEqual([]);
		expect(result.state).toBe("succeeded");
		expect(result.branchPushed).toBe(false);
		const row = await ctx.repos.runs.require(runId);
		expect(row.deliveryResult).toMatchObject({
			outcome: "withheld",
			reason: "no_authorization",
			commit: null,
			headAtFinalize: SHA,
		});
	});

	test("a cancelled outcome withholds even an authorized commit", async () => {
		await authorize(ctx, runId);
		const { result, pushes } = await reap(ctx, runId, { outcome: "cancelled" });
		expect(pushes).toEqual([]);
		expect(result.state).toBe("cancelled");
		expect((await ctx.repos.runs.require(runId)).deliveryResult).toMatchObject({
			outcome: "withheld",
			reason: "cancelled",
			commit: SHA,
		});
	});

	test("a recorded cancel request withholds a run that still reaped succeeded", async () => {
		await authorize(ctx, runId);
		await ctx.repos.events.append({
			runId,
			sandboxEventSeq: 1,
			ts: new Date().toISOString(),
			kind: "cancel.requested",
			stream: "system",
			payload: {},
		});
		const { pushes } = await reap(ctx, runId);
		expect(pushes).toEqual([]);
		expect((await ctx.repos.runs.require(runId)).deliveryResult?.reason).toBe("cancelled");
	});

	test("a failed run withholds an authorized commit", async () => {
		await authorize(ctx, runId);
		const { result, pushes } = await reap(ctx, runId, { outcome: "failed" });
		expect(pushes).toEqual([]);
		expect(result.state).toBe("failed");
		expect((await ctx.repos.runs.require(runId)).deliveryResult?.reason).toBe("run_failed");
	});

	test("an authorization for another branch is withheld", async () => {
		await authorize(ctx, runId, { branch: "someone/else" });
		const { pushes } = await reap(ctx, runId);
		expect(pushes).toEqual([]);
		expect((await ctx.repos.runs.require(runId)).deliveryResult?.reason).toBe("branch_mismatch");
	});

	test("a run that never started records never_started and pushes nothing", async () => {
		const base = await ctx.repos.runs.require(ctx.runId);
		const queued = await ctx.repos.runs.create({
			agentName: "refactor-bot",
			projectId: base.projectId ?? "",
			prompt: "p",
			renderedAgentJson: {},
			trigger: "manual",
			sandboxId: "bur_aaaaaaaaaaaa",
			sandboxRunId: "run_xxxxxxxxxxxx",
			deliveryMode: "governed",
		});
		const { pushes } = await reap(ctx, queued.id, { outcome: "failed" });
		expect(pushes).toEqual([]);
		expect((await ctx.repos.runs.require(queued.id)).deliveryResult?.reason).toBe("never_started");
	});

	test("a rejected delivery fails the run closed with no rescue-ref push", async () => {
		await authorize(ctx, runId);
		const { result, pushes } = await reap(ctx, runId, {
			failPush: "! [rejected] non-fast-forward",
		});
		expect(result.state).toBe("failed");
		expect(result.failureReason).toBe("finalize_failed");
		// Only the delivery push was attempted: no `warren/rescue/<runId>` push.
		expect(pushes.map((p) => p.args.at(-1))).toEqual([`${SHA}:refs/heads/${BRANCH}`]);
		expect(result.salvageRescueRef).toBeNull();
		expect((await ctx.repos.runs.require(runId)).deliveryResult).toMatchObject({
			outcome: "failed",
			commit: SHA,
		});
		const events = await deliveryEvents(ctx, runId);
		expect(events.map((e) => e.kind)).toEqual([REAP_DELIVERY_EVENTS.failed]);
	});

	test("opens no PR unless the authorization asked for one, and never arms auto-merge", async () => {
		await authorize(ctx, runId, { openPr: false });
		const a = countingForge();
		await reap(ctx, runId, { forge: a.forge });
		expect(a.counts.open + a.counts.find).toBe(0);
	});

	test("opens the PR when authorized with openPr, still without auto-merge", async () => {
		await authorize(ctx, runId, { openPr: true });
		const a = countingForge();
		const { result } = await reap(ctx, runId, { forge: a.forge });
		expect(a.counts.open).toBe(1);
		expect(a.counts.arm).toBe(0);
		expect(result.prUrl).not.toBeNull();
		const events = await ctx.repos.events.listByRun(runId);
		expect(events.some((e) => e.kind.startsWith("reap.auto_merge_"))).toBe(false);
	});

	test("opens no PR when operator auto-open is disabled, even with openPr", async () => {
		await authorize(ctx, runId, { openPr: true });
		const a = countingForge();
		const f = fakeFs();
		const e = fakeExec();
		await reapRun({
			runId,
			outcome: "succeeded",
			repos: ctx.repos,
			...reapDeps(fakeBurrowClient(makeBurrow()), { fs: f.fs, exec: e.exec }),
			fs: f.fs,
			exec: e.exec,
			forge: a.forge,
			autoOpenPr: { ...AUTO_OPEN, enabled: false },
		});
		expect(a.counts.open + a.counts.find).toBe(0);
	});

	test("opens no PR when the delivered commit is zero commits ahead", async () => {
		await authorize(ctx, runId, { openPr: true });
		const a = countingForge();
		const f = fakeFs();
		const e = fakeExec({ revListCount: "0" });
		await reapRun({
			runId,
			outcome: "succeeded",
			repos: ctx.repos,
			...reapDeps(fakeBurrowClient(makeBurrow()), { fs: f.fs, exec: e.exec }),
			fs: f.fs,
			exec: e.exec,
			forge: a.forge,
			autoOpenPr: AUTO_OPEN,
		});
		expect(a.counts.open + a.counts.find).toBe(0);
		expect((await ctx.repos.runs.require(runId)).deliveryResult?.outcome).toBe("delivered");
	});

	test("opens no PR for a failed delivery even with openPr", async () => {
		await authorize(ctx, runId, { openPr: true });
		const a = countingForge();
		await reap(ctx, runId, { forge: a.forge, failPush: "! [rejected] non-fast-forward" });
		expect(a.counts.open + a.counts.find).toBe(0);
	});

	test("opens no PR for a withheld delivery even with openPr", async () => {
		await authorize(ctx, runId, { openPr: true });
		const a = countingForge();
		await reap(ctx, runId, { forge: a.forge, outcome: "failed" });
		expect(a.counts.open + a.counts.find).toBe(0);
		expect((await ctx.repos.runs.require(runId)).deliveryResult?.outcome).toBe("withheld");
	});

	test("opens no PR and stays succeeded when no forge is wired", async () => {
		await authorize(ctx, runId, { openPr: true });
		const f = fakeFs();
		const e = fakeExec();
		const result = await reapRun({
			runId,
			outcome: "succeeded",
			repos: ctx.repos,
			...reapDeps(fakeBurrowClient(makeBurrow()), { fs: f.fs, exec: e.exec }),
			fs: f.fs,
			exec: e.exec,
			autoOpenPr: AUTO_OPEN,
		});
		expect(result.state).toBe("succeeded");
		expect(result.prUrl).toBeNull();
		expect((await ctx.repos.runs.require(runId)).deliveryResult?.outcome).toBe("delivered");
	});

	test("skips auto-plan-run dispatch for a governed run", async () => {
		await authorize(ctx, runId);
		await reap(ctx, runId);
		const events = await ctx.repos.events.listByRun(runId);
		expect(events.find((e) => e.kind === "auto_plan_run_skipped")?.payloadJson).toMatchObject({
			reason: "governed_delivery",
		});
	});
});

describe("reapRun standard delivery is unchanged", () => {
	let ctx: Ctx;

	beforeEach(async () => {
		ctx = await setup();
	});

	afterEach(async () => {
		await ctx.db.close();
	});

	test("a standard run still pushes HEAD and records no delivery result", async () => {
		const { pushes } = await reap(ctx, ctx.runId);
		expect(pushes.map((p) => p.args)).toEqual([["push", "origin", `HEAD:${BRANCH}`]]);
		const row = await ctx.repos.runs.require(ctx.runId);
		expect(row.deliveryMode).toBe("standard");
		expect(row.deliveryResult).toBeNull();
		expect(await deliveryEvents(ctx, ctx.runId)).toEqual([]);
	});
});
