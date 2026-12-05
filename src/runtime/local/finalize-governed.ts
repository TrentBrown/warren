/**
 * LocalProvider and Docker glue for the governed push stage
 * (docs/design/governed-delivery.md). It runs host-side over the live
 * workspace. It adapts `ReapExec`, which rejects on a non-zero exit, onto the
 * never-throwing `GovernedGitRunner`, splices the minted push credential into
 * every git call (only `push` and `ls-remote` talk to origin), and maps the
 * shared stage onto finalize's trail and collector.
 */

import { scrubSecretText } from "../../observability/event-scrub.ts";
import type { ReapExec } from "../../runs/reap/types.ts";
import { gitCredentialGitEnv } from "../../workspace/git/credential-env.ts";
import type { FinalizeIntent, FinalizeStage } from "../contract.ts";
import type { FinalizeDeliveryIntent } from "../contract-delivery.ts";
import { finalizeGoverned, type GovernedFinalizeOutcome } from "../governed-finalize.ts";
import type { GovernedGitRunner } from "../governed-push.ts";

/** The slice of finalize's trail and collector the governed stage writes to. */
export interface LocalGovernedSink {
	readonly trail: {
		ok(stage: FinalizeStage): void;
		skipped(stage: FinalizeStage): void;
		failed(stage: FinalizeStage, err: unknown): void;
	};
	readonly collector: {
		readonly events: { kind: string; payload: unknown }[];
		fail(step: "branch_push", err: unknown, path?: string): Promise<void>;
	};
}

/** Adapt the throwing `ReapExec` to the never-throwing governed runner. */
export function localGovernedGit(
	exec: ReapExec,
	workspacePath: string,
	env: Record<string, string>,
	secrets: readonly (string | undefined)[] = [],
): GovernedGitRunner {
	return async (args) => {
		try {
			const out = await exec.run("git", args, { cwd: workspacePath, timeoutMs: 60_000, env });
			return { exitCode: 0, stdout: out.stdout, stderr: out.stderr };
		} catch (err) {
			// `ReapExec` rejects with stderr in the message; `merge-base --is-ancestor`
			// uses exit 1 for "no", so a rejection reads as exit 1.
			// warren#6: the credential env's rewritten URL can ride that stderr.
			const stderr = scrubSecretText(err instanceof Error ? err.message : String(err), secrets);
			return { exitCode: 1, stdout: "", stderr };
		}
	};
}

/** Run the governed push stage for `intent.delivery` against a live local workspace. */
export function finalizeGovernedLocal(
	intent: FinalizeIntent & { delivery: FinalizeDeliveryIntent },
	countBase: string | null,
	workspacePath: string,
	exec: ReapExec,
	sink: LocalGovernedSink,
): Promise<GovernedFinalizeOutcome> {
	const git = localGovernedGit(exec, workspacePath, gitCredentialGitEnv(intent.gitCredential), [
		intent.gitCredential?.secret,
	]);
	return finalizeGoverned(intent.delivery, intent.branch, countBase, git, {
		stageOk: (stage) => sink.trail.ok(stage),
		stageSkipped: (stage) => sink.trail.skipped(stage),
		stageFailed: (stage, err) => sink.trail.failed(stage, err),
		failPush: (err) => sink.collector.fail("branch_push", err, workspacePath),
		event: (ev) => {
			sink.collector.events.push(ev);
		},
	});
}
