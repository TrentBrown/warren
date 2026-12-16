import { credentials, prepare, readProfile, verifyKit } from "./pilot/files.ts";
import { probe } from "./pilot/probe.ts";

export async function main(
	args: string[],
	send: Parameters<typeof probe>[2],
	report: Pick<Console, "log" | "error"> = console,
) {
	const [mode, source, destination, secrets] = args;
	if (
		!source ||
		!destination ||
		!(
			(mode === "prepare" && args.length === 3) ||
			((mode === "check" || mode === "probe") && args.length === 4 && secrets)
		)
	) {
		report.error("Use prepare PROFILE KIT or check|probe PROFILE KIT SECRETS");
		return 2;
	}
	let stage = "operator profile";
	try {
		const p = readProfile(source, destination);
		if (mode === "prepare") {
			stage = "private pilot kit preparation and render";
			prepare(p, destination);
			report.log(
				"Prepared private pilot inputs. Credentials and external access unverified. No infrastructure changes.",
			);
			return 0;
		}
		stage = "pilot kit and render";
		verifyKit(p, destination);
		stage = "credential files";
		if (!secrets) return 2;
		const access = credentials(secrets);
		if (mode === "check") {
			report.log("Local kit and file checks passed. All external access unverified.");
			return 0;
		}
		stage = "external checks";
		if (process.env.BUN_CONFIG_VERBOSE_FETCH || process.env.NODE_DEBUG) {
			report.error("Unverified: disable debug logging before probing.");
			return 1;
		}
		const result = await probe(p, access, send);
		if (!result.ok) {
			report.error(`Unverified: ${result.stage}.`);
			return 1;
		}
		report.log(
			`Partial preflight passed. Server manifest ${result.server}. Both worker manifests denied anonymous reads.`,
		);
		report.log(
			"Limits checked against declared usage. Verify usage, storage, pricing, remaining credentials and real pulls separately. No provisioning.",
		);
		return 0;
	} catch {
		report.error(`Unverified: ${stage}.`);
		return 1;
	}
}

if (import.meta.main)
	process.exitCode = await main(process.argv.slice(2), (url, init) => fetch(url, init));
