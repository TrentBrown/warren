/**
 * `finalizeLocalWorkspace` with a governed intent against a real git remote
 * (docs/design/governed-delivery.md). It covers the LocalProvider and Docker
 * finalize, which share this host-side pipeline.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReapExec, ReapFs } from "../../runs/reap/types.ts";
import type { FinalizeIntent } from "../contract.ts";
import { finalizeLocalWorkspace } from "./finalize.ts";

const GIT_ENV = {
	GIT_AUTHOR_NAME: "t",
	GIT_AUTHOR_EMAIL: "t@example.invalid",
	GIT_COMMITTER_NAME: "t",
	GIT_COMMITTER_EMAIL: "t@example.invalid",
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_CONFIG_GLOBAL: "/dev/null",
};

function git(cwd: string, args: readonly string[]): string {
	const p = Bun.spawnSync(["git", ...args], { cwd, env: { ...process.env, ...GIT_ENV } });
	if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr.toString()}`);
	return p.stdout.toString().trim();
}

function commit(cwd: string, name: string): string {
	writeFileSync(join(cwd, name), `${name}\n`);
	git(cwd, ["add", name]);
	git(cwd, ["commit", "-q", "-m", name]);
	return git(cwd, ["rev-parse", "HEAD"]);
}

/** A real-git `ReapExec` (rejects on non-zero, like `defaultExec`), recording argv. */
function realExec(calls: string[][]): ReapExec {
	return {
		run: async (cmd, args, opts) => {
			calls.push([cmd, ...args]);
			const p = Bun.spawnSync([cmd, ...args], {
				cwd: opts.cwd,
				env: { ...process.env, ...GIT_ENV, ...(opts.env ?? {}) },
			});
			if (p.exitCode !== 0) throw new Error(p.stderr.toString() || `${cmd} failed`);
			return { stdout: p.stdout.toString(), stderr: p.stderr.toString() };
		},
	};
}

const NO_FS: ReapFs = {
	readFile: async () => null,
	writeFile: async () => {},
	readdir: async () => [],
	exists: async () => false,
} as unknown as ReapFs;

let root: string;
let remote: string;
let ws: string;
let candidate: string;
let drifted: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "finalize-governed-"));
	remote = join(root, "remote.git");
	ws = join(root, "ws");
	git(root, ["init", "-q", "--bare", "-b", "main", remote]);
	git(root, ["clone", "-q", remote, ws]);
	git(ws, ["checkout", "-q", "-b", "main"]);
	commit(ws, "base");
	git(ws, ["push", "-q", "origin", "main"]);
	git(ws, ["checkout", "-q", "-b", "topic"]);
	candidate = commit(ws, "reviewed");
	drifted = commit(ws, "unreviewed");
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function intent(delivery: FinalizeIntent["delivery"]): FinalizeIntent {
	return {
		branch: "topic",
		push: false,
		artifacts: [],
		commit: [],
		baseBranch: "main",
		...(delivery !== undefined ? { delivery } : {}),
	};
}

function remoteTip(): string | null {
	const p = Bun.spawnSync(["git", "rev-parse", "--verify", "--quiet", "refs/heads/topic"], {
		cwd: remote,
	});
	return p.exitCode === 0 ? p.stdout.toString().trim() : null;
}

describe("finalizeLocalWorkspace (governed)", () => {
	test("delivers the authorized commit, not the drifted HEAD, with evidence", async () => {
		const calls: string[][] = [];
		const target = { workspacePath: ws, readTracker: async () => null };
		const r = await finalizeLocalWorkspace(
			target,
			intent({ mode: "governed", commit: candidate, expectedRemoteSha: null }),
			{ fs: NO_FS, exec: realExec(calls) },
		);
		expect(remoteTip()).toBe(candidate);
		expect(r.pushed).toBe(true);
		expect(r.commitsAhead).toBe(1);
		expect(r.delivery).toMatchObject({
			commit: candidate,
			branch: "topic",
			headAtFinalize: drifted,
			headMatchesCommit: false,
			delivered: true,
			expectedRemoteSha: null,
		});
		expect(calls.some((c) => c[1] === "push" && c.includes("HEAD:topic"))).toBe(false);
		expect(calls.some((c) => c[1] === "commit")).toBe(false);
		expect(r.stages).toContainEqual({ stage: "branch_push", status: "ok" });
	});

	test("an unauthorized governed intent pushes nothing but reports HEAD", async () => {
		const calls: string[][] = [];
		const target = { workspacePath: ws, readTracker: async () => null };
		const r = await finalizeLocalWorkspace(target, intent({ mode: "governed" }), {
			fs: NO_FS,
			exec: realExec(calls),
		});
		expect(remoteTip()).toBeNull();
		expect(calls.some((c) => c[1] === "push")).toBe(false);
		expect(r.pushed).toBe(false);
		expect(r.delivery).toMatchObject({ commit: null, headAtFinalize: drifted, delivered: false });
		expect(r.stages).toContainEqual({ stage: "branch_push", status: "skipped" });
	});

	test("a failed delivery records a failed branch_push stage and reap_failed", async () => {
		git(ws, ["push", "-q", "origin", `${drifted}:refs/heads/topic`]);
		const target = { workspacePath: ws, readTracker: async () => null };
		const r = await finalizeLocalWorkspace(
			target,
			intent({ mode: "governed", commit: candidate }),
			{ fs: NO_FS, exec: realExec([]) },
		);
		expect(remoteTip()).toBe(drifted);
		expect(r.pushed).toBe(false);
		expect(r.delivery?.delivered).toBe(false);
		expect(r.stages.find((s) => s.stage === "branch_push")?.status).toBe("failed");
		expect(r.events.some((e) => e.kind === "reap_failed")).toBe(true);
	});
});
