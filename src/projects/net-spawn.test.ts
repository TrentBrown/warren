/**
 * warren#6: project clone and refresh authenticate through the credential
 * env's `insteadOf` rewrite. Git can echo the rewritten URL (secret as
 * userinfo) and the bare secret in stderr, and a spawn failure can carry it
 * in its message. No `ProjectUnavailableError` may carry it.
 */
import { describe, expect, test } from "bun:test";
import { cloneProjectRepo, type SpawnFn } from "./clone.ts";
import { ProjectUnavailableError } from "./errors.ts";
import { credentialNetEnv } from "./net-spawn.ts";
import { CFG, ok } from "./refresh.test-helpers.ts";
import { refreshProjectClone } from "./refresh.ts";

const SECRET = "s3cretNoKnownShape42";
const CREDENTIAL = { username: "x-access-token", secret: SECRET, host: "github.com" };
const LEAK =
	`fatal: unable to access 'https://x-access-token:${SECRET}@github.com/o/r.git/': ` +
	`403 (credential ${SECRET})`;

/** Fails each command `pick` selects: exit 128 with the leak, or a thrown spawn error. */
function leakySpawn(pick: (cmd: readonly string[]) => "exit" | "throw" | null): SpawnFn {
	return async (cmd) => {
		const mode = pick(cmd);
		if (mode === "throw") throw new Error(`spawn failed: ${LEAK}`);
		if (mode === "exit") return { stdout: "", stderr: LEAK, exitCode: 128 };
		if (cmd[1] === "rev-parse") return ok(`${"a".repeat(40)}\n`);
		return ok();
	};
}

async function failureOf(promise: Promise<unknown>): Promise<ProjectUnavailableError> {
	try {
		await promise;
	} catch (err) {
		expect(err).toBeInstanceOf(ProjectUnavailableError);
		return err as ProjectUnavailableError;
	}
	throw new Error("expected a ProjectUnavailableError");
}

function expectClean(err: Error): void {
	expect(err.message).not.toContain(SECRET);
	expect(err.message).not.toContain("x-access-token:");
	expect(err.cause).toBeUndefined();
}

const cloneInput = (spawn: SpawnFn) => ({
	config: CFG,
	gitUrl: "https://github.com/o/r.git",
	owner: "o",
	name: "r",
	gitCredential: CREDENTIAL,
	spawn,
	exists: () => false,
	mkdirp: async () => {},
	rmrf: async () => {},
});

const refreshInput = (spawn: SpawnFn, fetchCommit?: string) => ({
	config: CFG,
	localPath: "/data/projects/o/r",
	ref: "main",
	gitCredential: CREDENTIAL,
	spawn,
	exists: () => true,
	armHooks: false,
	...(fetchCommit !== undefined ? { fetchCommit } : {}),
});

describe("project git failure redaction (warren#6)", () => {
	test("credentialNetEnv carries the secret beside the env, and nothing without one", () => {
		expect(credentialNetEnv(CREDENTIAL).secrets).toEqual([SECRET]);
		expect(credentialNetEnv(undefined)).toEqual({});
	});

	test("a failed clone's error carries no credential", async () => {
		const spawn = leakySpawn((cmd) => (cmd[1] === "clone" ? "exit" : null));
		const err = await failureOf(cloneProjectRepo(cloneInput(spawn)));
		expect(err.message).toContain("git clone failed");
		expectClean(err);
	});

	test("a clone spawn failure's error carries no credential", async () => {
		const spawn = leakySpawn((cmd) => (cmd[1] === "clone" ? "throw" : null));
		expectClean(await failureOf(cloneProjectRepo(cloneInput(spawn))));
	});

	test("a failed default-branch set-head carries no credential", async () => {
		const spawn = leakySpawn((cmd) =>
			cmd[1] === "symbolic-ref" || cmd[2] === "set-head" ? "exit" : null,
		);
		const err = await failureOf(cloneProjectRepo(cloneInput(spawn)));
		expect(err.message).toContain("default branch");
		expectClean(err);
	});

	test("a failed refresh fetch carries no credential", async () => {
		const spawn = leakySpawn((cmd) => (cmd[1] === "fetch" ? "exit" : null));
		const err = await failureOf(refreshProjectClone(refreshInput(spawn)));
		expect(err.message).toContain("fetch");
		expectClean(err);
	});

	test("a failed fetch-only (pinned commit) refresh carries no credential", async () => {
		const spawn = leakySpawn((cmd) => (cmd[1] === "fetch" ? "throw" : null));
		const err = await failureOf(refreshProjectClone(refreshInput(spawn, "b".repeat(40))));
		expectClean(err);
	});
});
