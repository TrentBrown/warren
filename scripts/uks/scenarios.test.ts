import { expect, test } from "bun:test";
import { RuntimeAdmissionError } from "../../src/runtime/errors.ts";
import { renderError } from "../../src/server/errors.ts";
import { pressure, refusal, Snapshot } from "./admission.ts";
import { scenarios, simulate } from "./scenarios.ts";

const env = {
	WARREN_GIT_AUTHOR_NAME: "warren-rehearsal",
	WARREN_GIT_AUTHOR_EMAIL: "rehearsal@example.invalid",
	WARREN_K8S_AGENT_IMAGE: "registry.invalid/rehearsal/warren-agent:offline-v1",
	WARREN_K8S_INIT_IMAGE: "registry.invalid/rehearsal/warren-workspace-init:offline-v1",
	WARREN_K8S_IMAGE_PULL_POLICY: "Always",
	WARREN_K8S_MAX_PROJECT_CONCURRENCY: "3",
	WARREN_K8S_MAX_QUEUE_DEPTH: "50",
	WARREN_K8S_MAX_PENDING_PODS: "20",
};
const profile = { env, min: 2, max: 10 };

test("single-project bursts drain after retaining every refusal", async () => {
	const { bursts, mixed, queue } = await scenarios(profile);
	expect(
		bursts.map((b) => [
			b.jobs,
			b.completed,
			b.projectCap,
			b.peakActive,
			b.peakPending,
			b.peakWorkers,
			b.idleWorkers,
			b.deferrals,
			b.backoffSeconds,
		]),
	).toEqual([
		[10, 10, 3, 3, 0, 2, 2, 12, 90],
		[10, 10, 20, 10, 6, 5, 2, 0, 0],
		[20, 20, 3, 3, 0, 2, 2, 57, 180],
		[20, 20, 20, 20, 16, 10, 2, 0, 0],
	]);
	expect(mixed).toEqual({
		deferrals: [
			{ id: "run_0", reason: "project_concurrency_exceeded", at: 0, delay: 30 },
			{ id: "run_0", reason: "cluster_pending_saturated", at: 30, delay: 30 },
		],
		completed: 1,
		backoffSeconds: 60,
	});
	expect(queue).toEqual({ accepted: 50, rejected: 51, reason: "queue_depth_exceeded", delay: 30 });
});

test("queue is Warren's own 49/50 boundary and rejected attempts never write", async () => {
	const snapshot = new Snapshot(env);
	snapshot.background = pressure(49, "Running");
	expect(await snapshot.attempt("run_50")).toBeUndefined();
	expect(snapshot.pods).toHaveLength(1);
	expect(await snapshot.attempt("run_51")).toEqual({ reason: "queue_depth_exceeded", delay: 30 });
	expect(snapshot.pods).toHaveLength(1);
});

test("cluster pressure clears below 20 pending even with other projects running", async () => {
	const result = await simulate(profile, 1, undefined, (i) => [
		...pressure(20 - i, "Pending"),
		...pressure(1, "Running"),
	]);
	expect(result.backoffSeconds).toBe(30);
	expect(result.completed).toBe(1);
});

test("fail if the ceiling cannot fit the admitted pods or pressure persists", async () => {
	await expect(simulate({ ...profile, max: 4 }, 10, 20)).rejects.toThrow("cannot fit");
	let attempts = 0;
	await expect(
		simulate(profile, 1, undefined, () => {
			attempts++;
			return pressure(20, "Pending");
		}),
	).rejects.toThrow("eight attempts");
	expect(attempts).toBe(8);
});

test("only typed, known capacity refusals with a matching positive retry time qualify", () => {
	const error = new RuntimeAdmissionError("full", {
		reason: "queue_depth_exceeded",
		retryAfterSeconds: 30,
	});
	const http = renderError(error);
	expect(refusal(error)).toEqual({ reason: "queue_depth_exceeded", delay: 30 });
	expect(() => refusal(new Error("timeout"), http)).toThrow("ambiguous");
	expect(() =>
		refusal(new RuntimeAdmissionError("unknown", { reason: "unknown", retryAfterSeconds: 30 })),
	).toThrow("ambiguous");
	expect(() => refusal(error, { ...http, status: 503 })).toThrow("response");
	expect(() =>
		refusal(error, { ...http, envelope: { error: { code: "other", message: "other" } } }),
	).toThrow("response");
	for (const value of ["", "0", "-2", "1.5", "3e1", "30s", " 30", "31", "9007199254740992"]) {
		expect(() => refusal(error, { ...http, headers: { "Retry-After": value } })).toThrow(
			"Retry-After",
		);
	}
	expect(() => refusal(error, { ...http, headers: undefined })).toThrow("Retry-After");
});
