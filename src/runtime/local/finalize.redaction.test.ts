/**
 * warren#6: the local push authenticates through the credential env's
 * `insteadOf` rewrite, and git can echo the rewritten URL (secret as userinfo)
 * plus the bare secret. `ReapExec` rejects with that stderr as the message; no
 * stage, event or governed runner output may carry it.
 */
import { describe, expect, test } from "bun:test";
import { fakeBurrowClient, fakeExec, fakeFs, makeBurrow } from "../../runs/reap/test-helpers.ts";
import type { ReapExec } from "../../runs/reap/types.ts";
import type { FinalizeIntent, RunHandle } from "../contract.ts";
import { localGovernedGit } from "./finalize-governed.ts";

const SECRET = "s3cretNoKnownShape42";
const CREDENTIAL = { username: "x-access-token", secret: SECRET, host: "github.com" };
const LEAK =
	`fatal: unable to access 'https://x-access-token:${SECRET}@github.com/o/r.git/': ` +
	`403 (credential ${SECRET})`;
const WS = "/data/sandbox/ws";
const HANDLE: RunHandle = {
	runId: "run_redact0001",
	sandboxId: "bur_aaaaaaaaaaaa",
	providerRunId: "run_zzzzzzzzzzzz",
};

function expectClean(value: unknown): void {
	const text = JSON.stringify(value);
	expect(text).not.toContain(SECRET);
	expect(text).not.toContain("x-access-token:");
}

describe("local push failure redaction (warren#6)", () => {
	test("a failed push records no credential in stages or events", async () => {
		const fs = fakeFs({});
		const exec = fakeExec({ failPush: LEAK });
		const client = fakeBurrowClient(makeBurrow({ workspacePath: WS }), {});
		const provider = client.withFinalizeSeams(fs.fs, exec.exec);
		const intent: FinalizeIntent = {
			branch: "warren/run-1",
			push: true,
			artifacts: [],
			baseBranch: "main",
			gitCredential: CREDENTIAL,
		};
		const result = await provider.finalize(HANDLE, intent);
		expect(result.pushed).toBe(false);
		expect(result.stages.find((s) => s.stage === "branch_push")?.status).toBe("failed");
		expectClean(result.stages);
		expectClean(result.events);
	});

	test("the governed runner's failure stderr carries no credential", async () => {
		const exec: ReapExec = {
			run: async () => {
				throw new Error(LEAK);
			},
		};
		const git = localGovernedGit(exec, WS, {}, [SECRET]);
		const out = await git(["push", "origin", "HEAD:refs/heads/x"]);
		expect(out.exitCode).toBe(1);
		expect(out.stderr).toContain("unable to access");
		expectClean(out);
	});
});
