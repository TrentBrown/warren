/**
 * warren#6: reap's credentialed git calls (the PR-context fetch over an
 * authenticated URL, the rescue push over the credential env) reject with
 * git's stderr, which can echo the credential as URL userinfo and bare. The
 * degraded-context event and the salvage notes must not carry it.
 */
import { describe, expect, test } from "bun:test";
import { gatherPrContext } from "./pr-context.ts";
import { salvageWorkspace } from "./salvage.ts";
import { fakeExec, fakeFs } from "./test-helpers.ts";
import type { ReapExec } from "./types.ts";

const SECRET = "s3cretNoKnownShape42";
const CREDENTIAL = { username: "x-access-token", secret: SECRET, host: "github.com" };
const LEAK =
	`fatal: unable to access 'https://x-access-token:${SECRET}@github.com/o/r.git/': ` +
	`403 (credential ${SECRET})`;

function expectClean(value: unknown): void {
	const text = JSON.stringify(value);
	expect(text).not.toContain(SECRET);
	expect(text).not.toContain("x-access-token:");
}

describe("reap git failure redaction (warren#6)", () => {
	test("a failed PR-context fetch emits a degraded event with no credential", async () => {
		const exec: ReapExec = {
			run: async () => {
				throw new Error(LEAK);
			},
		};
		const emitted: { kind: string; payload: unknown }[] = [];
		await gatherPrContext({
			workspacePath: null,
			projectPath: "/data/projects/o/r",
			baseBranch: "main",
			prompt: "no seed here",
			exec,
			cloneFetch: {
				runBranch: "run-1",
				runId: "run-abc",
				gitUrl: "https://github.com/o/r.git",
				gitCredential: CREDENTIAL,
			},
			emit: async (kind, payload) => {
				emitted.push({ kind, payload });
			},
		});
		const degraded = emitted.find((e) => e.kind === "reap.pr_open_context_degraded");
		expect(degraded?.payload).toMatchObject({ reason: "clone_fetch_failed" });
		expectClean(emitted);
	});

	test("a failed rescue push notes no credential", async () => {
		const out = await salvageWorkspace({
			runId: "run-abc",
			workspacePath: "/ws",
			baseBranch: "main",
			gitCredential: CREDENTIAL,
			exec: fakeExec({ failPush: LEAK }).exec,
			fs: fakeFs({}).fs,
		});
		expect(out.rescueRef).toBeNull();
		expect(out.errors.some((e) => e.startsWith("rescue push to"))).toBe(true);
		expectClean(out.errors);
	});
});
