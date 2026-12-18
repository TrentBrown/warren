import { check, RehearsalFailure } from "../check.ts";
import { admission, gate } from "./admission.ts";
import { isolation } from "./network.ts";
import { claims, mutation } from "./origin.ts";
import { settings } from "./settings.ts";
import { workloads } from "./workloads.ts";

export function render(args: string[], input: string) {
	const [mode] = args;
	check(
		args.length === 0 ||
			(args.length === 1 && mode === "--lock") ||
			(args.length === 2 &&
				mode === "--allow-one-synthetic" &&
				args[1] === "--verified-shared-origin"),
		"Expected no arguments, --allow-one-synthetic --verified-shared-origin or --lock",
	);
	const profile = settings(input);
	// Transition lists cannot bootstrap the namespace. Review them against
	// the installed locked profile before applying either change.
	const items = mode
		? gate(mode === "--allow-one-synthetic")
		: [
				...isolation(profile.api),
				...gate(false),
				...claims(),
				...mutation(),
				...admission(profile),
				...workloads(profile),
			];
	return { apiVersion: "v1", kind: "List", items };
}

if (import.meta.main) {
	try {
		console.log(JSON.stringify(render(process.argv.slice(2), await Bun.stdin.text()), null, 2));
	} catch (error) {
		console.error(
			error instanceof RehearsalFailure ? error.message : "Cannot render development profile",
		);
		process.exitCode = 1;
	}
}
