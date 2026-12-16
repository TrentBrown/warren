import type { V1Pod } from "@kubernetes/client-node";
import { AdmissionConfigSchema } from "../../src/warren-config/resources-config.ts";
import { pressure, Snapshot } from "./admission.ts";
import { check } from "./check.ts";

interface Profile {
	env: Record<string, string>;
	min: number;
	max: number;
}

const slots = 2;
const maxAttempts = 8;

function workers(active: number, { min, max }: Profile) {
	const demand = Math.max(min, Math.ceil(active / slots));
	check(demand <= max, "cannot fit admitted runs");
	return demand;
}

function finish(pods: V1Pod[], completed: Set<string>) {
	for (const pod of pods) {
		const id = pod.metadata?.labels?.["warren.io/run-id"];
		check(
			id && !completed.has(id) && pod.status?.phase === "Running",
			"duplicate or invalid completion",
		);
		pod.status.phase = "Succeeded";
		completed.add(id);
	}
}

// Submit one wave at a time. The clock measures backoff only. All newly
// admitted pods become visible immediately and finish before the next wave.
export async function simulate(
	profile: Profile,
	jobs: number,
	override?: number,
	background: (round: number) => V1Pod[] = () => [],
) {
	const cluster = new Snapshot(profile.env);
	const ids = Array.from({ length: jobs }, (_, i) => `run_${i}`);
	const waiting = new Map(ids.map((id) => [id, 0]));
	const completed = new Set<string>();
	const deferrals: { id: string; reason: string; at: number; delay: number }[] = [];
	let now = 0,
		peakActive = 0,
		peakPending = 0,
		peakWorkers = profile.min;
	for (let wave = 0; waiting.size; wave++) {
		check(wave < maxAttempts, "capacity did not recover within eight attempts");
		cluster.background = background(wave);
		for (const [id, eligible] of waiting) {
			check(now >= eligible, "premature retry");
			const rejected = await cluster.attempt(id, override);
			if (!rejected) {
				waiting.delete(id);
				continue;
			}
			check(Number.isSafeInteger(now + rejected.delay), "retry clock overflow");
			waiting.set(id, now + rejected.delay);
			deferrals.push({ id, at: now, ...rejected });
		}
		const active = cluster.pods.filter((p) => p.status?.phase === "Pending");
		peakActive = Math.max(peakActive, active.length);
		const toStart = workers(active.length, profile);
		peakWorkers = Math.max(peakWorkers, toStart);
		peakPending = Math.max(peakPending, active.length - profile.min * slots);
		for (const pod of active) pod.status = { phase: "Running" };
		finish(active, completed);
		if (waiting.size) now = Math.max(...waiting.values());
	}
	const remaining = cluster.pods.filter((p) => p.status?.phase !== "Succeeded").length;
	check(
		!remaining && cluster.pods.length === jobs && ids.every((id) => completed.has(id)),
		"lost or duplicated jobs",
	);
	return {
		jobs,
		completed: completed.size,
		peakActive,
		peakPending,
		peakWorkers,
		idleWorkers: workers(remaining, profile),
		backoffSeconds: now,
		deferrals,
	};
}

async function burst(profile: Profile, jobs: 10 | 20, override?: number) {
	const { deferrals, ...result } = await simulate(profile, jobs, override);
	const expected = override ? jobs : 3;
	check(
		result.peakActive === expected &&
			result.peakWorkers === (override ? jobs / 2 : 2) &&
			result.idleWorkers === 2,
		"unexpected burst peak or drain",
	);
	check(
		deferrals.length === (override ? 0 : jobs === 10 ? 12 : 57) &&
			deferrals.every((d) => d.reason === "project_concurrency_exceeded" && d.delay === 30),
		"unexpected burst backpressure",
	);
	return { projectCap: override ?? 3, ...result, deferrals: deferrals.length };
}

async function mixed(profile: Profile) {
	const pending = pressure(20, "Pending");
	const states = [[...pressure(3, "Running", true), ...pending], pending];
	const { deferrals, completed, backoffSeconds } = await simulate(
		profile,
		1,
		undefined,
		(i) => states[i] ?? [],
	);
	const [first, second] = deferrals;
	check(
		deferrals.length === 2 &&
			first?.reason === "project_concurrency_exceeded" &&
			second?.reason === "cluster_pending_saturated" &&
			first.id === second.id &&
			second.at >= first.at + first.delay &&
			backoffSeconds >= second.at + second.delay,
		"mixed recovery",
	);
	return { deferrals, completed, backoffSeconds };
}

async function queueBoundary(profile: Profile) {
	const cluster = new Snapshot(profile.env);
	cluster.background = pressure(49, "Running");
	check(!(await cluster.attempt("run_50")), "queue rejected job 50");
	const refused = await cluster.attempt("run_51");
	check(
		refused?.reason === "queue_depth_exceeded" && cluster.pods.length === 1,
		"queue did not reject job 51",
	);
	return { accepted: 50, rejected: 51, ...refused };
}

export async function scenarios(profile: Profile) {
	const { maxConcurrentRuns } = AdmissionConfigSchema.parse({ maxConcurrentRuns: 20 });
	check(maxConcurrentRuns === 20, "project override");
	const bursts = [];
	for (const jobs of [10, 20] as const) {
		bursts.push(await burst(profile, jobs), await burst(profile, jobs, maxConcurrentRuns));
	}
	return { bursts, mixed: await mixed(profile), queue: await queueBoundary(profile) };
}
