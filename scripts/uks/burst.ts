import {
	AdmissionConfigSchema,
	ResourcesConfigSchema,
} from "../../src/warren-config/resources-config.ts";
import { pressure, Snapshot } from "./admission.ts";
import { inspectApplication } from "./application.ts";
import { inspectAutoscaler } from "./autoscaler.ts";
import { budget, burstQuota, capacity } from "./burst-capacity.ts";
import { check, RehearsalFailure } from "./check.ts";
import { fixture, readPlan, renderExample } from "./render.ts";

type Env = Record<string, string>;
const heavyProject = {
	projectId: "proj_large",
	projectResources: ResourcesConfigSchema.parse({
		requests: { memoryMiB: 8192 },
		limits: { memoryMiB: 8192 },
	}),
};

async function baseline(env: Env, jobs: number) {
	const api = new Snapshot(env);
	let refused = 0;
	for (let i = 0; i < jobs; i++) {
		const rejection = await api.attempt(`normal_${i}`);
		check(Boolean(rejection) === i >= 3, "normal admission order");
		if (rejection) {
			check(rejection.reason === "project_concurrency_exceeded", "normal refusal reason");
			refused++;
		}
	}
	check(api.pods.length === 3 && refused === jobs - 3, "unexpected normal admission");
	return { jobs, admitted: api.pods.length, refused };
}

async function batch(env: Env, jobs: number, heavy: number) {
	const api = new Snapshot(env, 4096);
	for (let i = 0; i < jobs; i++) {
		const result = await api.attempt(`burst_${i}`, undefined, i < heavy ? heavyProject : undefined);
		check(!result, "unexpected burst refusal");
	}
	const ids = new Set(api.pods.map((p) => p.metadata?.labels?.["warren.io/run-id"]));
	check(
		ids.size === jobs && api.pods.every((p) => p.status?.phase === "Pending"),
		"missing or duplicate pending run",
	);
	return api.pods;
}

async function boundaries(env: Env) {
	const lower = AdmissionConfigSchema.parse({ maxConcurrentRuns: 2 }).maxConcurrentRuns;
	const tests = [
		{ before: pressure(19, "Running", true), reason: "project_concurrency_exceeded" },
		{
			before: pressure(1, "Running", true),
			reason: "project_concurrency_exceeded",
			override: lower,
		},
		{ before: pressure(24, "Pending"), reason: "cluster_pending_saturated" },
		{ before: pressure(49, "Running"), reason: "queue_depth_exceeded" },
	];
	const results = [];
	for (const { before, reason, override } of tests) {
		const api = new Snapshot(env, 4096);
		api.background = before;
		check(!(await api.attempt("last", override)), "premature refusal");
		const rejection = await api.attempt("over", override);
		check(rejection?.reason === reason && api.pods.length === 1, "incorrect admission boundary");
		results.push({ presentWhenRefused: before.length + 1, ...rejection });
	}
	return results;
}

async function rehearse(args: string[]) {
	check(
		!args.length || (args.length === 1 && args[0] === "--mock-plan"),
		"expected no arguments or --mock-plan",
	);
	const plan = args.length
		? readPlan(await Bun.stdin.text(), 20)
		: { ...fixture, groups: { workers: { min: 2, max: 20 } } };
	const standard = inspectApplication(renderExample(fixture).application);
	const { application, addons } = renderExample(plan, undefined, "burst");
	const env = inspectApplication(application, "burst");
	const bounds = inspectAutoscaler(addons, 20);
	const quota = burstQuota(application);
	const normal = [];
	const batches = [];
	for (const jobs of [10, 20]) {
		normal.push(await baseline(standard, jobs));
		for (const heavy of [0, jobs, jobs / 2]) {
			const result = capacity(await batch(env, jobs, heavy), quota, bounds);
			check(
				result.heavy === heavy && result.admitted === jobs && result.atCeilingWait === 0,
				"batch mismatch",
			);
			batches.push(result);
		}
	}
	const limited = capacity(await batch(env, 20, 0), quota, { min: 2, max: 3 });
	check(limited.atCeilingWait === 14, "limited capacity comparison");
	return {
		mode: "Offline simulation. No jobs dispatched or live scaling observed.",
		assumptions:
			"Serial admission, empty namespace. Ideal ordinary-first packing. Idle target assumes completion and successful scale-down. No time estimate.",
		workers: bounds,
		budget,
		normal,
		batches,
		limited,
		boundaries: await boundaries(env),
	};
}

try {
	console.log(JSON.stringify(await rehearse(process.argv.slice(2)), null, 2));
} catch (error) {
	console.error(
		"Burst rehearsal failed.",
		error instanceof RehearsalFailure
			? error.message
			: "Check mock plan, local tools and manifests.",
	);
	process.exitCode = 1;
}
