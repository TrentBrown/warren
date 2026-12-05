/**
 * warren#6: the seed-close fetch and push authenticate through the credential
 * env's `insteadOf` rewrite, so git's failure text can echo the secret as URL
 * userinfo and bare. The thrown errors must not carry it.
 */
import { describe, expect, test } from "bun:test";
import type { SpawnFn } from "../projects/index.ts";
import type { IssueTracker } from "../tracker/contract.ts";
import { closeMergedChildSeed } from "./close-child-seed.ts";

const SECRET = "s3cretNoKnownShape42";
const LEAK =
	`fatal: unable to access 'https://x-access-token:${SECRET}@github.com/o/r.git/': ` +
	`403 (credential ${SECRET})`;

const tracker: IssueTracker = {
	capabilities: {
		supportsPlans: true,
		supportsMetadata: true,
		supportsScheduledIssues: true,
		isGitNative: true,
	},
	getIssue: async () => {
		throw new Error("unused");
	},
	listIssueStatuses: async () => new Map(),
	closeIssue: async () => {},
};

function run(spawn: SpawnFn) {
	return closeMergedChildSeed({
		projectPath: "/data/projects/o/r",
		defaultBranch: "main",
		seedId: "warren-0001",
		projectId: "prj_1",
		issueTracker: tracker,
		spawn,
		gitBinary: "git",
		gitCredential: { username: "x-access-token", secret: SECRET, host: "github.com" },
	});
}

async function messageOf(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
	} catch (err) {
		return (err as Error).message;
	}
	throw new Error("expected closeMergedChildSeed to throw");
}

function expectClean(message: string): void {
	expect(message).not.toContain(SECRET);
	expect(message).not.toContain("x-access-token:");
}

describe("closeMergedChildSeed redaction (warren#6)", () => {
	test("a failed push throws without the credential", async () => {
		const spawn: SpawnFn = async (cmd) => {
			if (cmd.includes("status"))
				return { stdout: " M .seeds/issues.jsonl\n", stderr: "", exitCode: 0 };
			if (cmd.includes("push")) return { stdout: "", stderr: LEAK, exitCode: 128 };
			return { stdout: "", stderr: "", exitCode: 0 };
		};
		const message = await messageOf(run(spawn));
		expect(message).toContain("git push failed");
		expectClean(message);
	});

	test("a fetch spawn failure throws without the credential", async () => {
		const spawn: SpawnFn = async (cmd) => {
			if (cmd.includes("fetch")) throw new Error(`spawn failed: ${LEAK}`);
			return { stdout: "", stderr: "", exitCode: 0 };
		};
		const message = await messageOf(run(spawn));
		expect(message).toContain("failed to spawn git fetch");
		expectClean(message);
	});
});
