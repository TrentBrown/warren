/**
 * In-pod governed delivery (docs/design/governed-delivery.md): a governed intent
 * pushes exactly `delivery.commit` to `refs/heads/<branch>` and never HEAD;
 * without a commit it pushes nothing and reports HEAD as evidence; a standard
 * intent keeps the historical `HEAD:<branch>` push.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	collectFinalizeResult,
	type FinalizeFs,
	type FinalizeGitRunner,
} from "./finalize-collect.ts";
import { IN_POD_FINALIZE_WIRE_VERSION, type InPodFinalizeIntent } from "./finalize-wire.ts";

const SHA = "1".repeat(40);
const HEAD_SHA = "2".repeat(40);
const TREE = "3".repeat(40);

const NO_FS: FinalizeFs = {
	readFile: async (p) => {
		throw new Error(`ENOENT ${p}`);
	},
	readdir: async (p) => {
		throw new Error(`ENOTDIR ${p}`);
	},
};

type Reply = { exitCode?: number; stdout?: string; stderr?: string };

/** Scripted git: `reply(args)` decides each call; every argv is recorded. */
function scriptedGit(reply: (args: string[]) => Reply): {
	git: FinalizeGitRunner;
	calls: string[][];
} {
	const calls: string[][] = [];
	const git: FinalizeGitRunner = async (args) => {
		calls.push(args);
		const r = reply(args);
		return { exitCode: r.exitCode ?? 0, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
	};
	return { git, calls };
}

const REV_PARSE: Record<string, string> = {
	HEAD: HEAD_SHA,
	[`${SHA}^{commit}`]: SHA,
	[`${SHA}^{tree}`]: TREE,
};

function revParse(rest: string[]): Reply {
	const sha = REV_PARSE[rest[rest.length - 1] ?? ""];
	return sha !== undefined ? { stdout: `${sha}\n` } : { exitCode: 1 };
}

/** Plausible in-pod repo answers; `push` / `ls-remote` overridable. */
function repoReplies(over: { push?: Reply; lsRemote?: Reply } = {}) {
	const fixed: Record<string, Reply> = {
		"remote get-url": { stdout: "https://github.com/o/r.git\n" },
		push: over.push ?? {},
		"ls-remote": over.lsRemote ?? {},
		"rev-list": { stdout: "3\n" },
	};
	return (args: string[]): Reply => {
		const [cmd = "", ...rest] = args;
		if (cmd === "rev-parse") return revParse(rest);
		const key = cmd === "remote" ? `remote ${rest[0]}` : cmd;
		return fixed[key] ?? {};
	};
}

function governedIntent(over: Partial<InPodFinalizeIntent> = {}): InPodFinalizeIntent {
	return {
		version: IN_POD_FINALIZE_WIRE_VERSION,
		attemptId: "fin_governed0001",
		branch: "topic/x",
		push: false,
		artifacts: [],
		commit: [],
		baseBranch: "main",
		delivery: { mode: "governed", commit: SHA },
		...over,
	};
}

const stageStatus = (r: { stages: { stage: string; status: string }[] }, stage: string) =>
	r.stages.find((s) => s.stage === stage)?.status;

describe("collectFinalizeResult (governed, scripted git)", () => {
	test("withheld (no commit): pushes nothing and reports HEAD as evidence", async () => {
		const { git, calls } = scriptedGit(repoReplies());
		const r = await collectFinalizeResult(
			governedIntent({ delivery: { mode: "governed" }, gitToken: "tok" }),
			"/ws",
			{ fs: NO_FS, git },
		);
		expect(calls.some((c) => c[0] === "push")).toBe(false);
		expect(calls.some((c) => c[0] === "remote" && c[1] === "set-url")).toBe(false);
		expect(r.pushed).toBe(false);
		expect(stageStatus(r, "branch_push")).toBe("skipped");
		expect(r.delivery).toEqual({
			commit: null,
			branch: "topic/x",
			tree: null,
			headAtFinalize: HEAD_SHA,
			headMatchesCommit: false,
			delivered: false,
		});
	});

	test("delivers exactly the authorized commit over a re-authenticated origin", async () => {
		const { git, calls } = scriptedGit(repoReplies());
		const r = await collectFinalizeResult(
			governedIntent({ gitToken: "ghs_tok", delivery: { mode: "governed", commit: SHA } }),
			"/ws",
			{ fs: NO_FS, git },
		);
		const pushes = calls.filter((c) => c[0] === "push");
		expect(pushes).toEqual([["push", "origin", `${SHA}:refs/heads/topic/x`]]);
		for (const arg of pushes[0] ?? []) {
			expect(arg.includes("HEAD")).toBe(false);
			expect(arg.startsWith("+")).toBe(false);
		}
		const setUrls = calls.filter((c) => c[0] === "remote" && c[1] === "set-url");
		expect(setUrls[0]?.[3]).toContain("ghs_tok");
		expect(setUrls[1]?.[3]).toBe("https://github.com/o/r.git");
		// The push happens between authenticate and restore.
		const pushIdx = calls.findIndex((c) => c[0] === "push");
		expect(calls.indexOf(setUrls[0] as string[])).toBeLessThan(pushIdx);
		expect(calls.indexOf(setUrls[1] as string[])).toBeGreaterThan(pushIdx);
		expect(r.pushed).toBe(true);
		expect(r.commitsAhead).toBe(3);
		expect(r.prBranch).toBe("topic/x");
		expect(r.delivery).toMatchObject({
			commit: SHA,
			tree: TREE,
			headAtFinalize: HEAD_SHA,
			headMatchesCommit: false,
			delivered: true,
		});
		expect(stageStatus(r, "branch_push")).toBe("ok");
	});

	test("a pinned lease rides the push argv after the ancestry check", async () => {
		const expected = "4".repeat(40);
		const { git, calls } = scriptedGit(repoReplies());
		await collectFinalizeResult(
			governedIntent({ delivery: { mode: "governed", commit: SHA, expectedRemoteSha: expected } }),
			"/ws",
			{ fs: NO_FS, git },
		);
		expect(calls.find((c) => c[0] === "merge-base")).toEqual([
			"merge-base",
			"--is-ancestor",
			expected,
			SHA,
		]);
		expect(calls.find((c) => c[0] === "push")).toEqual([
			"push",
			`--force-with-lease=refs/heads/topic/x:${expected}`,
			"origin",
			`${SHA}:refs/heads/topic/x`,
		]);
	});

	test("a rejected push fails the stage, emits reap_failed, and is not delivered", async () => {
		const { git } = scriptedGit(
			repoReplies({ push: { exitCode: 1, stderr: "! [rejected] (non-fast-forward)" } }),
		);
		const r = await collectFinalizeResult(governedIntent(), "/ws", { fs: NO_FS, git });
		expect(r.pushed).toBe(false);
		expect(stageStatus(r, "branch_push")).toBe("failed");
		expect(r.events.some((e) => e.kind === "reap_failed")).toBe(true);
		expect(r.delivery?.delivered).toBe(false);
		expect(r.delivery?.error).toContain("rejected");
		expect(r.prBranch).toBeNull();
	});

	test("a standard intent still pushes HEAD:<branch> (regression)", async () => {
		const { git, calls } = scriptedGit(repoReplies());
		const r = await collectFinalizeResult(
			governedIntent({ push: true, delivery: undefined }),
			"/ws",
			{ fs: NO_FS, git },
		);
		expect(calls.filter((c) => c[0] === "push")).toEqual([["push", "origin", "HEAD:topic/x"]]);
		expect("delivery" in r).toBe(false);
	});
});

/* -------------------------------------------------------------------------- */
/* Real git: the remote branch ends at the authorized commit, not HEAD         */
/* -------------------------------------------------------------------------- */

const GIT_ENV = {
	GIT_AUTHOR_NAME: "t",
	GIT_AUTHOR_EMAIL: "t@example.invalid",
	GIT_COMMITTER_NAME: "t",
	GIT_COMMITTER_EMAIL: "t@example.invalid",
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_CONFIG_GLOBAL: "/dev/null",
};

function sh(cwd: string, args: readonly string[]) {
	const p = Bun.spawnSync(["git", ...args], { cwd, env: { ...process.env, ...GIT_ENV } });
	return { exitCode: p.exitCode ?? 1, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
}

function must(cwd: string, args: readonly string[]): string {
	const r = sh(cwd, args);
	if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
	return r.stdout.trim();
}

function commitFile(cwd: string, name: string): string {
	writeFileSync(join(cwd, name), `${name}\n`);
	must(cwd, ["add", name]);
	must(cwd, ["commit", "-q", "-m", name]);
	return must(cwd, ["rev-parse", "HEAD"]);
}

describe("collectFinalizeResult (governed, real git)", () => {
	let root: string;
	let remote: string;
	let ws: string;
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "k8s-governed-"));
		remote = join(root, "remote.git");
		ws = join(root, "ws");
		must(root, ["init", "-q", "--bare", "-b", "main", remote]);
		must(root, ["clone", "-q", remote, ws]);
		must(ws, ["checkout", "-q", "-b", "main"]);
		commitFile(ws, "base");
		must(ws, ["push", "-q", "origin", "main"]);
		must(ws, ["checkout", "-q", "-b", "topic/x"]);
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	test("delivers the authorized commit even when HEAD drifted past it", async () => {
		const authorized = commitFile(ws, "reviewed");
		const drifted = commitFile(ws, "unreviewed");
		const git: FinalizeGitRunner = async (args, opts) => sh(opts?.cwd ?? ws, args);
		const r = await collectFinalizeResult(
			governedIntent({
				delivery: { mode: "governed", commit: authorized, expectedRemoteSha: null },
			}),
			ws,
			{ fs: NO_FS, git },
		);
		expect(r.pushed).toBe(true);
		expect(r.commitsAhead).toBe(1);
		expect(must(remote, ["rev-parse", "refs/heads/topic/x"])).toBe(authorized);
		expect(r.delivery).toMatchObject({
			commit: authorized,
			headAtFinalize: drifted,
			headMatchesCommit: false,
			delivered: true,
		});
	});
});
