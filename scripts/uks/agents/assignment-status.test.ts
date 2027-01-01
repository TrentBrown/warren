import { expect, test } from "bun:test";
import {
	assignmentProfile,
	validateObservation,
} from "../../../src/runtime/remote/assignment-link.ts";
import { readJsonBody } from "../../../src/server/handlers/index.ts";
import { bootstrapOperatorToken } from "../../../src/server/main/token-bootstrap.ts";
import type { RouteContext } from "../../../src/server/types.ts";

test("a Codex assignment never mints or logs a first-boot token", () => {
	const entries: object[] = [];
	const logger = { info: (value: object) => entries.push(value) };
	const env = { WARREN_CODEX_ASSIGNMENT: "{}", WARREN_DATA_DIR: "/dev/null/unused" };
	for (const token of [undefined, "", "  "]) {
		expect(() =>
			bootstrapOperatorToken({
				env: { ...env, ...(token !== undefined ? { WARREN_API_TOKEN: token } : {}) },
				logger,
			}),
		).toThrow("explicit operator token");
	}
	expect(
		bootstrapOperatorToken({ env: { ...env, WARREN_API_TOKEN: "test" }, logger }).tokenBoot?.source,
	).toBe("env");
	expect(entries).toEqual([]);
});
test("rejects ambiguous status and profile inputs", () => {
	const p = {
		runId: "run_0123456789ab",
		base: "a".repeat(40),
		job: `agent-${"3".repeat(32)}`,
		digest: "b".repeat(64),
		socket: "/tmp/not-used",
	};
	expect(assignmentProfile(undefined, true)).toBeUndefined();
	expect(() => assignmentProfile(JSON.stringify(p), false)).toThrow();
	expect(() => assignmentProfile("{}", true)).toThrow();
	const ok = {
		runId: p.runId,
		base: p.base,
		job: p.job,
		generation: "id",
		phase: "complete" as const,
		account: false,
		stop: false,
		branch: `refs/heads/warren/${p.job}`,
		commit: "c".repeat(40),
	};
	expect(validateObservation(p, ok)).toEqual(ok);
	const common = { runId: p.runId, base: p.base, job: p.job, stop: false, account: false };
	for (const phase of ["provisioning", "interactive", "checking", "publishing"])
		expect(() => validateObservation(p, { ...common, phase, generation: null })).toThrow();
	for (const phase of ["accepted", "pending", "publishing"])
		expect(() =>
			validateObservation(p, {
				...common,
				phase,
				generation: phase === "publishing" ? "uid" : null,
				stop: true,
			}),
		).toThrow();
	for (const change of [
		{ other: 1 },
		{ account: true },
		{ generation: null },
		{ stop: true },
		{ phase: "failed" },
		{ runId: "run_1123456789ab" },
		{ branch: "other" },
	]) {
		expect(() => validateObservation(p, { ...ok, ...change })).toThrow();
	}
});

test("assignment configuration preserves large local prompts", async () => {
	const prompt = "a".repeat(66 * 1024);
	const request = new Request("http://localhost/runs", {
		method: "POST",
		body: JSON.stringify({ prompt, placement: "local" }),
	});
	expect((await readJsonBody({ request } as RouteContext, true)).prompt).toHaveLength(
		prompt.length,
	);
});
