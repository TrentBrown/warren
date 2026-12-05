/**
 * warren#6: the existing-branch probe runs `git ls-remote` with the credential
 * env, so a spawn failure can carry the rewritten URL (secret as userinfo) and
 * the bare secret. The validation error must not carry it.
 */
import { describe, expect, test } from "bun:test";
import type { SpawnFn } from "../projects/index.ts";
import { assertBranchOnRemote } from "./target-branch.ts";

const SECRET = "s3cretNoKnownShape42";
const LEAK =
	`fatal: unable to access 'https://x-access-token:${SECRET}@github.com/o/r.git/': ` +
	`403 (credential ${SECRET})`;

describe("assertBranchOnRemote redaction (warren#6)", () => {
	test("a failed ls-remote spawn throws without the credential", async () => {
		const spawn: SpawnFn = async () => {
			throw new Error(LEAK);
		};
		let message = "";
		try {
			await assertBranchOnRemote({
				gitUrl: "https://github.com/o/r.git",
				branch: "topic/x",
				spawn,
				gitCredential: { username: "x-access-token", secret: SECRET, host: "github.com" },
				cwd: "/data/projects/o/r",
			});
		} catch (err) {
			message = (err as Error).message;
		}
		expect(message).toContain("could not verify branch");
		expect(message).not.toContain(SECRET);
		expect(message).not.toContain("x-access-token:");
	});
});
