/**
 * Governed exact-commit delivery: the one push implementation every finalize
 * backend runs for a governed run (`docs/design/governed-delivery.md`).
 *
 * Standard finalize pushes `HEAD:<branch>`, i.e. whatever the agent left
 * checked out. A governed run instead pushes exactly the commit an operator
 * authorized, `<commit>:refs/heads/<branch>`, and never with a `+` refspec.
 *
 * - With no lease, the remote's fast-forward rule is the drift check.
 * - With `expectedRemoteSha: null`, `--force-with-lease=<ref>:` makes the
 *   push create-only.
 * - With `expectedRemoteSha: <sha>`, the lease pins the remote tip. Because a
 *   lease permits a non-fast-forward update, the expected tip must first be
 *   proven an ancestor of the commit, so delivery never rewrites history.
 *
 * Both the LocalProvider (host-side, `../local/finalize.ts`) and the K8s
 * in-pod harness (`../k8s/finalize-collect.ts`) run this through an injected
 * git runner, so the two backends cannot drift. The runner owns cwd,
 * credentials and timeouts. This module never throws: every failure folds
 * into the returned evidence.
 */

import type { RunDeliveryResult } from "../core/wire.ts";

/** One git invocation, workspace-scoped by the caller. Never throws. */
export type GovernedGitRunner = (
	args: readonly string[],
) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

export interface GovernedPushRequest {
	readonly commit: string;
	readonly branch: string;
	/** Absent ⇒ no lease; `null` ⇒ create-only; SHA ⇒ pinned remote tip. */
	readonly expectedRemoteSha?: string | null;
	/** Resolved base ref for the commits-ahead count; null ⇒ count skipped. */
	readonly countBase: string | null;
}

/** Evidence of one governed push attempt. */
export interface GovernedPushOutcome {
	readonly delivered: boolean;
	readonly replayed: boolean;
	readonly tree: string | null;
	readonly headAtFinalize: string | null;
	readonly commitsAhead: number | null;
	/** Failure detail (verification or push stderr). Absent on success. */
	readonly error?: string;
	/** Raw push stderr+stdout on a rejected push, for the policy-rejection parser. */
	readonly pushOutput?: string;
}

/** The refspec a governed push uses: exact commit, explicit ref, no `+`. */
export function governedRefspec(commit: string, branch: string): string {
	return `${commit}:refs/heads/${branch}`;
}

/** The lease flag for `expectedRemoteSha`, or `null` when no lease applies. */
export function governedLeaseFlag(
	branch: string,
	expectedRemoteSha: string | null | undefined,
): string | null {
	if (expectedRemoteSha === undefined) return null;
	return `--force-with-lease=refs/heads/${branch}:${expectedRemoteSha ?? ""}`;
}

async function revParse(git: GovernedGitRunner, rev: string): Promise<string | null> {
	const res = await git(["rev-parse", "--verify", "--quiet", rev]);
	const out = res.stdout.trim();
	return res.exitCode === 0 && out !== "" ? out : null;
}

/** Workspace HEAD, or null when it cannot be read (unborn branch, broken repo). */
export function readWorkspaceHead(git: GovernedGitRunner): Promise<string | null> {
	return revParse(git, "HEAD");
}

/**
 * Pre-push checks: the authorized object is a commit in this workspace, and a
 * pinned `expectedRemoteSha` is an ancestor of it. Returns the commit's tree
 * on success, or an error string.
 */
async function verifyCandidate(
	git: GovernedGitRunner,
	req: GovernedPushRequest,
): Promise<{ tree: string } | { error: string }> {
	const resolved = await revParse(git, `${req.commit}^{commit}`);
	if (resolved !== req.commit) {
		return { error: `authorized commit ${req.commit} is not a commit in the workspace` };
	}
	const tree = await revParse(git, `${req.commit}^{tree}`);
	if (tree === null) return { error: `cannot read the tree of ${req.commit}` };
	if (typeof req.expectedRemoteSha === "string") {
		const anc = await git(["merge-base", "--is-ancestor", req.expectedRemoteSha, req.commit]);
		if (anc.exitCode === 1) {
			return {
				error: `expectedRemoteSha ${req.expectedRemoteSha} is not an ancestor of ${req.commit}; refusing to rewrite ${req.branch}`,
			};
		}
		if (anc.exitCode !== 0) {
			return {
				error: `cannot verify expectedRemoteSha ${req.expectedRemoteSha} against ${req.commit}: ${anc.stderr.trim() || "unknown object"}`,
			};
		}
	}
	return { tree };
}

/** True when `origin`'s `refs/heads/<branch>` already points at `commit`. */
async function remoteAlreadyAt(
	git: GovernedGitRunner,
	branch: string,
	commit: string,
): Promise<boolean> {
	const res = await git(["ls-remote", "origin", `refs/heads/${branch}`]);
	if (res.exitCode !== 0) return false;
	const first = res.stdout.trim().split(/\s+/)[0];
	return first === commit;
}

async function countAhead(
	git: GovernedGitRunner,
	countBase: string | null,
	commit: string,
): Promise<number | null> {
	if (countBase === null) return null;
	const res = await git(["rev-list", "--count", "--first-parent", `${countBase}..${commit}`]);
	if (res.exitCode !== 0) return null;
	const n = Number.parseInt(res.stdout.trim(), 10);
	return Number.isFinite(n) ? n : null;
}

/**
 * Deliver exactly `req.commit` to `refs/heads/<req.branch>` on `origin`.
 *
 * Idempotent: when the push fails but the remote branch already holds the
 * commit (a recovery re-reap, or a retried K8s intent after a lost result),
 * the delivery is reported as `delivered` with `replayed: true`.
 */
export async function pushGovernedCommit(
	git: GovernedGitRunner,
	req: GovernedPushRequest,
): Promise<GovernedPushOutcome> {
	const headAtFinalize = await readWorkspaceHead(git);
	const verified = await verifyCandidate(git, req);
	if ("error" in verified) {
		return {
			delivered: false,
			replayed: false,
			tree: null,
			headAtFinalize,
			commitsAhead: null,
			error: verified.error,
		};
	}
	const lease = governedLeaseFlag(req.branch, req.expectedRemoteSha);
	const args = [
		"push",
		...(lease !== null ? [lease] : []),
		"origin",
		governedRefspec(req.commit, req.branch),
	];
	const push = await git(args);
	let replayed = false;
	if (push.exitCode !== 0) {
		if (!(await remoteAlreadyAt(git, req.branch, req.commit))) {
			const output = `${push.stderr}\n${push.stdout}`.trim();
			return {
				delivered: false,
				replayed: false,
				tree: verified.tree,
				headAtFinalize,
				commitsAhead: null,
				error: output || "git push failed",
				pushOutput: output,
			};
		}
		replayed = true;
	}
	return {
		delivered: true,
		replayed,
		tree: verified.tree,
		headAtFinalize,
		commitsAhead: await countAhead(git, req.countBase, req.commit),
	};
}

/** Project a push outcome onto the persisted evidence fields (reap adds outcome/reason/at). */
export function governedEvidence(
	req: Pick<GovernedPushRequest, "commit" | "branch" | "expectedRemoteSha">,
	outcome: GovernedPushOutcome,
): Omit<RunDeliveryResult, "outcome" | "reason" | "at"> {
	return {
		commit: req.commit,
		branch: req.branch,
		tree: outcome.tree,
		headAtFinalize: outcome.headAtFinalize,
		headMatchesCommit: outcome.headAtFinalize === req.commit,
		...(req.expectedRemoteSha !== undefined ? { expectedRemoteSha: req.expectedRemoteSha } : {}),
		...(outcome.replayed ? { replayed: true } : {}),
		...(outcome.error !== undefined ? { error: outcome.error } : {}),
	};
}
