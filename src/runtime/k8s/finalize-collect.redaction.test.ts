/**
 * warren#6: the in-pod pushes run over a temporarily authenticated origin, so
 * git's failure text can carry the token as URL userinfo and bare. None of the
 * text the finalize result or the salvage notes surface may carry it.
 */
import { describe, expect, test } from "bun:test";
import {
	collectFinalizeResult,
	type FinalizeFs,
	type FinalizeGitRunner,
} from "./finalize-collect.ts";
import { IN_POD_FINALIZE_WIRE_VERSION, type InPodFinalizeIntent } from "./finalize-wire.ts";
import { collectSalvage, pushRescueRef } from "./salvage.ts";

const TOKEN = "s3cretNoKnownShape42";
const SHA = "1".repeat(40);
const LEAK = `https://x-access-token:${TOKEN}@github.com/o/r.git (credential ${TOKEN})`;

const NO_FS: FinalizeFs = {
	readFile: async (p) => {
		throw new Error(`ENOENT ${p}`);
	},
	readdir: async (p) => {
		throw new Error(`ENOTDIR ${p}`);
	},
};

/** Answers like a real repo, but every push fails and echoes the credential. */
const leakyGit: FinalizeGitRunner = async (args) => {
	const [cmd = "", sub = ""] = args;
	if (cmd === "push") {
		return {
			exitCode: 1,
			stdout: `To ${LEAK}\n ! [remote rejected] HEAD -> topic/x (push declined)`,
			stderr: `fatal: unable to access '${LEAK}': The requested URL returned error: 403`,
		};
	}
	if (cmd === "remote" && sub === "get-url") {
		return { exitCode: 0, stdout: "https://github.com/o/r.git\n", stderr: "" };
	}
	if (cmd === "rev-parse") return { exitCode: 0, stdout: `${SHA}\n`, stderr: "" };
	return { exitCode: 0, stdout: "", stderr: "" };
};

function intent(over: Partial<InPodFinalizeIntent>): InPodFinalizeIntent {
	return {
		version: IN_POD_FINALIZE_WIRE_VERSION,
		attemptId: "fin_redact00001",
		branch: "topic/x",
		push: true,
		artifacts: [],
		commit: [],
		baseBranch: "main",
		gitToken: TOKEN,
		...over,
	};
}

function expectClean(value: unknown): void {
	const text = JSON.stringify(value);
	expect(text).not.toContain(TOKEN);
	expect(text).not.toContain("x-access-token:");
}

describe("in-pod push failure redaction (warren#6)", () => {
	test("a failed standard push surfaces no token in stages or events", async () => {
		const r = await collectFinalizeResult(intent({}), "/ws", { fs: NO_FS, git: leakyGit });
		expect(r.pushed).toBe(false);
		expect(r.stages.find((s) => s.stage === "branch_push")?.status).toBe("failed");
		expectClean(r.stages);
		expectClean(r.events);
	});

	test("a failed governed push surfaces no token in stages, events or evidence", async () => {
		const r = await collectFinalizeResult(
			intent({ delivery: { mode: "governed", commit: SHA } }),
			"/ws",
			{ fs: NO_FS, git: leakyGit },
		);
		expect(r.pushed).toBe(false);
		expectClean(r.stages);
		expectClean(r.events);
		expectClean(r.delivery);
	});

	test("a failed rescue push notes no token", async () => {
		const notes: string[] = [];
		const ref = await pushRescueRef(
			{ runId: "run_1", workspacePath: "/ws", baseBranch: "main", gitToken: TOKEN },
			leakyGit,
			notes,
		);
		expect(ref).toBeNull();
		expect(notes.some((n) => n.startsWith("rescue push to"))).toBe(true);
		expectClean(notes);
	});

	/** A runner that rejects (spawn failure, timeout) with the credential in the message. */
	const rejectingPush: FinalizeGitRunner = async (args, opts) => {
		if (args[0] === "push") throw new Error(`spawn git failed: ${LEAK}`);
		return leakyGit(args, opts);
	};

	test("a rejected push runner throws out of finalize with no token", async () => {
		let message = "";
		try {
			await collectFinalizeResult(intent({}), "/ws", { fs: NO_FS, git: rejectingPush });
		} catch (err) {
			message = (err as Error).message;
		}
		expect(message).toContain("spawn git failed");
		expect(message).not.toContain(TOKEN);
		expect(message).not.toContain("x-access-token:");
	});

	test("a rejected rescue-push runner leaves salvage notes with no token", async () => {
		const out = await collectSalvage(
			{ runId: "run_1", workspacePath: "/ws", baseBranch: "main", gitToken: TOKEN },
			{ git: rejectingPush, readFileBytes: async () => new Uint8Array(), rm: async () => {} },
		);
		expect(out.notes.some((n) => n.includes("spawn git failed"))).toBe(true);
		expectClean(out.notes);
	});
});
