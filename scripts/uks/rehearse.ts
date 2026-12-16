import { inspectApplication } from "./application.ts";
import { inspectAutoscaler } from "./autoscaler.ts";
import { check, RehearsalFailure } from "./check.ts";
import { fixture, readPlan, renderExample } from "./render.ts";
import { scenarios } from "./scenarios.ts";

async function rehearse(args: string[]) {
	check(
		!args.length || (args.length === 1 && args[0] === "--mock-plan"),
		"expected no arguments or --mock-plan",
	);
	const plan = args.length ? readPlan(await Bun.stdin.text()) : fixture;
	const { application, addons } = renderExample(plan);
	const env = inspectApplication(application);
	const bounds = inspectAutoscaler(addons);
	const results = await scenarios({ env, ...bounds });
	console.log(
		JSON.stringify(
			{
				mode: "Offline simulation only. Deployment and run wiring checked. No jobs dispatched.",
				assumptions:
					"Two slots per worker. peakPending counts jobs beyond the idle slots. Time measures retry delays only.",
				unverified:
					"External Secrets, run default account pull patch, images, networking, scheduler, backups and live scale.",
				workers: bounds,
				...results,
			},
			null,
			2,
		),
	);
}

try {
	await rehearse(process.argv.slice(2));
} catch (error) {
	console.error(
		"UKS rehearsal failed.",
		error instanceof RehearsalFailure ? error.message : "Check input, local tools and manifests.",
	);
	process.exitCode = 1;
}
