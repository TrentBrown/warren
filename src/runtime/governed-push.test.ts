import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type GovernedGitRunner,
	governedEvidence,
	governedLeaseFlag,
	governedRefspec,
	pushGovernedCommit,
} from "./governed-push.ts";

const GIT_ENV = {
	GIT_AUTHOR_NAME: "t",
	GIT_AUTHOR_EMAIL: "t@example.invalid",
	GIT_COMMITTER_NAME: "t",
	GIT_COMMITTER_EMAIL: "t@example.invalid",
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_CONFIG_GLOBAL: "/dev/null",
};

function git(cwd: string, args: readonly string[]) {
	const p = Bun.spawnSync(["git", ...args], { cwd, env: { ...process.env, ...GIT_ENV } });
	return {
		exitCode: p.exitCode ?? 1,
		stdout: p.stdout.toString(),
		stderr: p.stderr.toString(),
	};
}

function must(cwd: string, args: readonly string[]): string {
	const r = git(cwd, args);
	if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
	return r.stdout.trim();
}

function commit(cwd: string, name: string): string {
	writeFileSync(join(cwd, name), `${name}\n`);
	must(cwd, ["add", name]);
	must(cwd, ["commit", "-q", "-m", name]);
	return must(cwd, ["rev-parse", "HEAD"]);
}

let root: string;
let remote: string;
let ws: string;
let base: string;
let b: string;
let c: string;
let runner: GovernedGitRunner;
let calls: string[][];

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "governed-push-"));
	remote = join(root, "remote.git");
	ws = join(root, "ws");
	must(root, ["init", "-q", "--bare", "-b", "main", remote]);
	must(root, ["clone", "-q", remote, ws]);
	must(ws, ["checkout", "-q", "-b", "main"]);
	base = commit(ws, "base");
	must(ws, ["push", "-q", "origin", "main"]);
	must(ws, ["checkout", "-q", "-b", "topic"]);
	b = commit(ws, "b");
	c = commit(ws, "c"); // HEAD drifted past the authorized commit
	calls = [];
	runner = async (args) => {
		calls.push([...args]);
		return git(ws, args);
	};
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function remoteTip(branch: string): string | null {
	const r = git(remote, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
	return r.exitCode === 0 ? r.stdout.trim() : null;
}

describe("pushGovernedCommit", () => {
	test("delivers the authorized commit, not the drifted HEAD", async () => {
		const out = await pushGovernedCommit(runner, { commit: b, branch: "topic", countBase: "main" });
		expect(out.delivered).toBe(true);
		expect(remoteTip("topic")).toBe(b);
		expect(out.headAtFinalize).toBe(c);
		expect(out.commitsAhead).toBe(1);
		expect(out.tree).toBe(must(ws, ["rev-parse", `${b}^{tree}`]));
		const ev = governedEvidence({ commit: b, branch: "topic" }, out);
		expect(ev.headMatchesCommit).toBe(false);
		expect(ev).not.toHaveProperty("expectedRemoteSha");
	});

	test("never uses a forced refspec or HEAD", async () => {
		await pushGovernedCommit(runner, {
			commit: b,
			branch: "topic",
			expectedRemoteSha: null,
			countBase: null,
		});
		const push = calls.find((a) => a[0] === "push");
		expect(push).toEqual([
			"push",
			"--force-with-lease=refs/heads/topic:",
			"origin",
			`${b}:refs/heads/topic`,
		]);
		expect(push?.some((a) => a.startsWith("+") || a.includes("HEAD"))).toBe(false);
	});

	test("create-only lease refuses an existing branch and reports failure", async () => {
		must(ws, ["push", "-q", "origin", `${base}:refs/heads/topic`]);
		const out = await pushGovernedCommit(runner, {
			commit: b,
			branch: "topic",
			expectedRemoteSha: null,
			countBase: null,
		});
		expect(out.delivered).toBe(false);
		expect(out.error).toBeDefined();
		expect(remoteTip("topic")).toBe(base);
	});

	test("pinned lease fast-forwards from the expected tip", async () => {
		must(ws, ["push", "-q", "origin", `${b}:refs/heads/topic`]);
		const out = await pushGovernedCommit(runner, {
			commit: c,
			branch: "topic",
			expectedRemoteSha: b,
			countBase: "main",
		});
		expect(out.delivered).toBe(true);
		expect(remoteTip("topic")).toBe(c);
		expect(out.headAtFinalize).toBe(c);
		expect(out.commitsAhead).toBe(2);
	});

	test("refuses a non-ancestor expected tip without pushing", async () => {
		must(ws, ["push", "-q", "origin", `${c}:refs/heads/topic`]);
		const out = await pushGovernedCommit(runner, {
			commit: b,
			branch: "topic",
			expectedRemoteSha: c,
			countBase: null,
		});
		expect(out.delivered).toBe(false);
		expect(out.error).toContain("not an ancestor");
		expect(calls.some((a) => a[0] === "push")).toBe(false);
		expect(remoteTip("topic")).toBe(c);
	});

	test("refuses a commit the workspace does not have", async () => {
		const missing = "0123456789abcdef0123456789abcdef01234567";
		const out = await pushGovernedCommit(runner, {
			commit: missing,
			branch: "topic",
			countBase: null,
		});
		expect(out.delivered).toBe(false);
		expect(out.error).toContain("is not a commit");
		expect(calls.some((a) => a[0] === "push")).toBe(false);
		expect(remoteTip("topic")).toBeNull();
	});

	test("refuses a tree object named as the commit", async () => {
		const tree = must(ws, ["rev-parse", `${b}^{tree}`]);
		const out = await pushGovernedCommit(runner, {
			commit: tree,
			branch: "topic",
			countBase: null,
		});
		expect(out.delivered).toBe(false);
		expect(calls.some((a) => a[0] === "push")).toBe(false);
	});

	test("a non-fast-forward rejection fails closed and keeps the push output", async () => {
		must(ws, ["push", "-q", "origin", `${c}:refs/heads/topic`]);
		const out = await pushGovernedCommit(runner, { commit: b, branch: "topic", countBase: null });
		expect(out.delivered).toBe(false);
		expect(out.pushOutput).toBeDefined();
		expect(remoteTip("topic")).toBe(c);
	});

	test("a repeated delivery of the same commit is a no-op success", async () => {
		const req = { commit: b, branch: "topic", expectedRemoteSha: null, countBase: "main" };
		expect((await pushGovernedCommit(runner, req)).delivered).toBe(true);
		const second = await pushGovernedCommit(runner, req);
		expect(second.delivered).toBe(true);
		expect(remoteTip("topic")).toBe(b);
	});

	test("reports replayed when the push fails but the remote already holds the commit", async () => {
		const scripted: GovernedGitRunner = async (args) => {
			if (args[0] === "push") return { exitCode: 1, stdout: "", stderr: "stale info" };
			if (args[0] === "ls-remote") {
				return { exitCode: 0, stdout: `${b}\trefs/heads/topic\n`, stderr: "" };
			}
			return git(ws, args);
		};
		const req = { commit: b, branch: "topic", expectedRemoteSha: null, countBase: null };
		const out = await pushGovernedCommit(scripted, req);
		expect(out.delivered).toBe(true);
		expect(out.replayed).toBe(true);
		expect(governedEvidence(req, out).replayed).toBe(true);
	});
});

describe("governedLeaseFlag", () => {
	test("maps absent, null and a SHA onto no lease, create-only and pinned", () => {
		expect(governedLeaseFlag("x", undefined)).toBeNull();
		expect(governedLeaseFlag("x", null)).toBe("--force-with-lease=refs/heads/x:");
		expect(governedLeaseFlag("x", "ab")).toBe("--force-with-lease=refs/heads/x:ab");
		expect(governedRefspec("ab", "x")).toBe("ab:refs/heads/x");
	});
});
