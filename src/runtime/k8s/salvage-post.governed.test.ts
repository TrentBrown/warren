/**
 * Governed delivery in the in-pod salvage windows (docs/design/governed-delivery.md):
 * a pod dispatched with `WARREN_DELIVERY_MODE=governed` never pushes a rescue
 * ref, because nothing unreviewed may reach origin, but it still banks the
 * bundle with warren. A standard pod keeps the rescue push (regression).
 */
import { describe, expect, test } from "bun:test";
import type { SalvageTrigger } from "../../core/wire.ts";
import type { FinalizeFs, FinalizeGitRunner } from "./finalize-collect.ts";
import { type FinalizeHttp, runFinalizeEntrypoint } from "./finalize-entrypoint.ts";
import { IN_POD_FINALIZE_WIRE_VERSION, type SalvageEnvelope } from "./finalize-wire.ts";
import { type SalvagePostEnv, type SalvagePostHttp, salvageAndPost } from "./salvage-post.ts";

const SHA = "5".repeat(40);

function recordingGit(): { git: FinalizeGitRunner; calls: string[][] } {
	const calls: string[][] = [];
	const git: FinalizeGitRunner = async (args) => {
		calls.push(args);
		if (args[0] === "remote" && args[1] === "get-url") {
			return { exitCode: 0, stdout: "https://github.com/o/r.git\n", stderr: "" };
		}
		if (args[0] === "rev-parse") {
			const rev = args[args.length - 1];
			if (rev === `${SHA}^{commit}` || rev === "HEAD") {
				return { exitCode: 0, stdout: `${SHA}\n`, stderr: "" };
			}
			if (rev === `${SHA}^{tree}`)
				return { exitCode: 0, stdout: `${"6".repeat(40)}\n`, stderr: "" };
		}
		if (args[0] === "push") return { exitCode: 1, stdout: "", stderr: "! [rejected] protected" };
		return { exitCode: 0, stdout: "", stderr: "" };
	};
	return { git, calls };
}

function recordingHttp(): { http: SalvagePostHttp; urls: string[]; bodies: unknown[] } {
	const urls: string[] = [];
	const bodies: unknown[] = [];
	return {
		urls,
		bodies,
		http: {
			post: async (url, _t, body) => {
				urls.push(url);
				bodies.push(body);
				if (url.endsWith("/git-credential")) return { status: 200, body: { gitToken: "ghs_mint" } };
				return { status: 200 };
			},
		},
	};
}

function env(governed: boolean | undefined): SalvagePostEnv {
	return {
		runId: "run_s",
		apiUrl: "http://warren:8080",
		apiToken: "tok",
		workspacePath: "/ws",
		baseBranch: "main",
		branch: "topic/s",
		gitToken: "pod-tok",
		salvageMaxWaitMs: 10,
		postMaxAttempts: 1,
		postRetryBaseMs: 1,
		...(governed !== undefined ? { governed } : {}),
	};
}

const bytes = async () => new TextEncoder().encode("bundle-bytes");
const TRIGGERS: SalvageTrigger[] = ["no_intent", "push_failed", "empty_push_dirty"];

async function runSalvage(governed: boolean | undefined, trigger: SalvageTrigger, token?: string) {
	const { git, calls } = recordingGit();
	const h = recordingHttp();
	await salvageAndPost(
		env(governed),
		h.http,
		async () => {},
		() => 0,
		() => {},
		trigger,
		token,
		git,
		bytes,
		async () => {},
		true,
	);
	return { calls, ...h };
}

describe("salvageAndPost (governed)", () => {
	for (const trigger of TRIGGERS) {
		test(`${trigger}: no credential mint, no rescue push, bundle still posted`, async () => {
			const { calls, urls, bodies } = await runSalvage(true, trigger, "intent-tok");
			expect(urls.some((u) => u.endsWith("/git-credential"))).toBe(false);
			expect(calls.some((c) => c[0] === "push")).toBe(false);
			expect(calls.some((c) => c[0] === "remote" && c[1] === "set-url")).toBe(false);
			expect(urls).toEqual(["http://warren:8080/runs/run_s/salvage"]);
			const env = bodies[0] as SalvageEnvelope;
			expect(env.trigger).toBe(trigger);
			expect(env.rescueRef).toBeNull();
			expect(env.bundleBase64).toBe(Buffer.from("bundle-bytes").toString("base64"));
		});
	}

	test("governed without an intent token also skips the callback mint", async () => {
		const { urls, calls } = await runSalvage(true, "no_intent", undefined);
		expect(urls.some((u) => u.endsWith("/git-credential"))).toBe(false);
		expect(calls.some((c) => c[0] === "push")).toBe(false);
	});

	test("standard (governed unset) keeps minting and attempting the rescue push", async () => {
		const { urls, calls } = await runSalvage(undefined, "no_intent", undefined);
		expect(urls.some((u) => u.endsWith("/git-credential"))).toBe(true);
		expect(calls.find((c) => c[0] === "push")).toEqual([
			"push",
			"origin",
			"HEAD:refs/heads/warren/rescue/run_s",
		]);
	});
});

/* -------------------------------------------------------------------------- */
/* End to end through the entrypoint                                          */
/* -------------------------------------------------------------------------- */

const NO_FS: FinalizeFs = {
	readFile: async (p) => {
		throw new Error(`ENOENT ${p}`);
	},
	readdir: async () => {
		throw new Error("ENOTDIR");
	},
};

const ENTRY_ENV = {
	WARREN_RUN_ID: "run_s",
	WARREN_API_URL: "http://warren:8080",
	WARREN_API_TOKEN: "tok",
	WARREN_WORKSPACE_PATH: "/ws",
	WARREN_BASE_BRANCH: "main",
	WARREN_BRANCH: "topic/s",
	WARREN_GIT_TOKEN: "pod-tok",
	WARREN_DELIVERY_MODE: "governed",
	WARREN_FINALIZE_MAX_WAIT_MS: "1",
	WARREN_SALVAGE_MAX_WAIT_MS: "10",
	WARREN_FINALIZE_EARLY_SALVAGE_MS: "0",
};

function entryHttp(intent: unknown): { http: FinalizeHttp; urls: string[]; bodies: unknown[] } {
	const urls: string[] = [];
	const bodies: unknown[] = [];
	return {
		urls,
		bodies,
		http: {
			get: async () => ({ status: 200, body: { intent } }),
			post: async (url, _t, body) => {
				urls.push(url);
				bodies.push(body);
				if (url.endsWith("/git-credential")) return { status: 200, body: { gitToken: "ghs_mint" } };
				return { status: 200 };
			},
		},
	};
}

function deps(http: FinalizeHttp, git: FinalizeGitRunner) {
	let clock = 0;
	return {
		http,
		git,
		fs: NO_FS,
		readFileBytes: bytes,
		rm: async () => {},
		sleep: async () => {},
		log: () => {},
		now: () => {
			clock += 5;
			return clock;
		},
	};
}

describe("runFinalizeEntrypoint (governed pod)", () => {
	test("no_intent: the bundle is posted and nothing is pushed", async () => {
		const { git, calls } = recordingGit();
		const h = entryHttp(null);
		const did = await runFinalizeEntrypoint(ENTRY_ENV, deps(h.http, git));
		expect(did).toBe(false);
		expect(calls.some((c) => c[0] === "push")).toBe(false);
		expect(h.urls.some((u) => u.endsWith("/git-credential"))).toBe(false);
		const salvage = h.bodies.find((b) => (b as SalvageEnvelope).trigger === "no_intent");
		expect((salvage as SalvageEnvelope).rescueRef).toBeNull();
	});

	test("push_failed: only the exact-commit push runs; salvage adds no rescue push", async () => {
		const { git, calls } = recordingGit();
		const h = entryHttp({
			version: IN_POD_FINALIZE_WIRE_VERSION,
			attemptId: "fin_governedsalv",
			branch: "topic/s",
			push: false,
			artifacts: [],
			commit: [],
			baseBranch: "main",
			gitToken: "intent-tok",
			delivery: { mode: "governed", commit: SHA },
		});
		await runFinalizeEntrypoint(ENTRY_ENV, deps(h.http, git));
		expect(calls.filter((c) => c[0] === "push")).toEqual([
			["push", "origin", `${SHA}:refs/heads/topic/s`],
		]);
		const salvage = h.bodies.find((b) => (b as SalvageEnvelope).trigger === "push_failed");
		expect(salvage).toBeDefined();
		expect((salvage as SalvageEnvelope).rescueRef).toBeNull();
		expect(h.urls.some((u) => u.endsWith("/git-credential"))).toBe(false);
	});
});
