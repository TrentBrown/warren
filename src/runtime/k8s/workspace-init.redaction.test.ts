import { describe, expect, test } from "bun:test";
import { WorkspaceMaterializationError } from "../../workspace/errors.ts";
import {
	failureMessage,
	type InitFs,
	type InitGitRunner,
	runWorkspaceInit,
} from "./workspace-init.ts";

/**
 * warren#6: a failed credentialed git command in the init container must not
 * print the token. The fake git fails the chosen commands the way real git
 * does: stderr echoes the authenticated URL, plus the bare secret, so both
 * the URL-userinfo pattern and the held-literal path are exercised.
 */

/** No known token shape, so only the held literal can catch it bare. */
const UNKNOWN = "s3cretNoKnownShape42";
const GHS = `ghs_${"Z".repeat(36)}`;

const noopFs: InitFs = {
	mkdir: () => Promise.resolve(),
	writeFile: () => Promise.resolve(),
	readFile: () => Promise.resolve("[]"),
};

function env(token: string, cache = false): Record<string, string> {
	return {
		WARREN_REPO_URL: "https://github.com/o/r.git",
		WARREN_BRANCH: "warren/run_1",
		WARREN_BASE_BRANCH: "main",
		WARREN_WORKSPACE_PATH: "/ws",
		WARREN_GIT_TOKEN: token,
		...(cache ? { WARREN_REPO_CACHE_DIR: "/repo-cache" } : {}),
	};
}

/** Fails every command `shouldFail` picks, echoing the auth URL and the bare token. */
function leakyGit(
	token: string,
	shouldFail: (args: string[]) => boolean,
	bareMirror = false,
): InitGitRunner {
	return (args) => {
		if (args.includes("--is-bare-repository")) {
			return Promise.resolve(
				bareMirror
					? { exitCode: 0, stdout: "true\n", stderr: "" }
					: { exitCode: 128, stdout: "", stderr: "fatal: not a git repository" },
			);
		}
		if (shouldFail(args)) {
			return Promise.resolve({
				exitCode: 128,
				stdout: `remote: token ${token} rejected`,
				stderr:
					`fatal: unable to access 'https://x-access-token:${token}@github.com/o/r.git/': ` +
					`Could not resolve host: github.com (credential ${token})`,
			});
		}
		return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
	};
}

const isClone = (args: string[]): boolean => args[0] === "clone";

async function captureFailure(promise: Promise<unknown>): Promise<Error> {
	try {
		await promise;
	} catch (err) {
		return err as Error;
	}
	throw new Error("expected runWorkspaceInit to fail");
}

function expectClean(text: string, token: string): void {
	expect(text).not.toContain(token);
	expect(text).not.toContain("x-access-token:");
}

describe("runWorkspaceInit redaction (warren#6)", () => {
	for (const [label, token] of [
		["unknown-shape held literal", UNKNOWN],
		["ghs_ token", GHS],
	] as const) {
		test(`a failed direct clone throws and prints no token (${label})`, async () => {
			const e = env(token);
			const err = await captureFailure(
				runWorkspaceInit(e, { git: leakyGit(token, isClone), fs: noopFs, log: () => {} }),
			);
			expect(err).toBeInstanceOf(WorkspaceMaterializationError);
			expect(err.message).toContain("git clone");
			expectClean(err.message, token);
			expectClean(failureMessage(err, e), token);
		});
	}

	test("a failed mirror clone logs a fallback warning with no token", async () => {
		const logs: string[] = [];
		const git = leakyGit(UNKNOWN, (args) => args[0] === "clone" && args[1] === "--mirror");
		await runWorkspaceInit(env(UNKNOWN, true), { git, fs: noopFs, log: (m) => logs.push(m) });
		const warning = logs.find((m) => m.includes("repo-cache path failed"));
		expect(warning).toBeDefined();
		for (const line of logs) expectClean(line, UNKNOWN);
	});

	test("a failed mirror fetch logs a fallback warning with no token", async () => {
		const logs: string[] = [];
		const git = leakyGit(UNKNOWN, (args) => args[0] === "fetch", true);
		await runWorkspaceInit(env(UNKNOWN, true), { git, fs: noopFs, log: (m) => logs.push(m) });
		expect(logs.some((m) => m.includes("repo-cache path failed"))).toBe(true);
		for (const line of logs) expectClean(line, UNKNOWN);
	});

	test("failureMessage scrubs a non-git error carrying the env token", () => {
		const e = env(UNKNOWN);
		const msg = failureMessage(new Error(`unexpected: ${UNKNOWN}`), e);
		expect(msg).not.toContain(UNKNOWN);
	});

	test("a rejected direct-clone runner throws with no token", async () => {
		const e = env(UNKNOWN);
		const git: InitGitRunner = async (args) => {
			if (args[0] === "clone") {
				throw new Error(
					`spawn git failed for https://x-access-token:${UNKNOWN}@github.com/o/r.git`,
				);
			}
			return { exitCode: 0, stdout: "", stderr: "" };
		};
		const err = await captureFailure(runWorkspaceInit(e, { git, fs: noopFs, log: () => {} }));
		expect(err).toBeInstanceOf(WorkspaceMaterializationError);
		expect(err.message).toContain("spawn git failed");
		expectClean(err.message, UNKNOWN);
	});

	test("a rejected mirror-clone runner logs a fallback warning with no token", async () => {
		const logs: string[] = [];
		const git: InitGitRunner = async (args) => {
			if (args[0] === "clone" && args[1] === "--mirror")
				throw new Error(`spawn failed (${UNKNOWN})`);
			if (args.includes("--is-bare-repository")) return { exitCode: 128, stdout: "", stderr: "" };
			return { exitCode: 0, stdout: "", stderr: "" };
		};
		await runWorkspaceInit(env(UNKNOWN, true), { git, fs: noopFs, log: (m) => logs.push(m) });
		expect(logs.some((m) => m.includes("repo-cache path failed"))).toBe(true);
		for (const line of logs) expectClean(line, UNKNOWN);
	});
});
