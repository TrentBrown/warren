import type { Command } from "commander";
import { diagnose, kubectl, options } from "../../diagnostics/k8s/doctor.ts";
import { type CliContext, outputMode, usageFailure } from "../output.ts";
import { type DoctorCheck, emitDoctorReport } from "./doctor.ts";

export function registerK8sDoctor(parent: Command, context: CliContext) {
	parent
		.command("k8s")
		.description("check isolation and readiness on an existing Kubernetes test deployment")
		.requiredOption("--context <name>", "kubectl context for the prepared deployment")
		.option("--namespace <name>", "run namespace (default warren-runs)")
		.requiredOption("--run-id <id>", "running restricted test run")
		.requiredOption("--terminal-run-id <id>", "previous completed test run on the same server")
		.requiredOption("--port <number>", "Warren port forwarded on 127.0.0.1 (uses WARREN_API_TOKEN)")
		.requiredOption("--policies <file>", "fresh JSON list of the two Warren NetworkPolicies")
		.option("--agent-process <name>", "Linux process name under PID 1 (default claude)")
		.option("--runtime-class <name>", "require this RuntimeClass on the running pod")
		.action(async (raw: unknown) => {
			const target = options.safeParse(raw);
			const token = context.env.WARREN_API_TOKEN?.trim();
			if (
				parent.options.some(
					(option) => parent.getOptionValueSource(option.attributeName()) === "cli",
				)
			) {
				process.exitCode = usageFailure(
					context,
					"doctor k8s does not accept parent doctor options",
				);
				return;
			}
			if (
				Object.entries(context.env).some(
					([name, value]) => /^(?:https?|all)_proxy$/i.test(name) && value,
				)
			) {
				process.exitCode = usageFailure(
					context,
					"Unset HTTP_PROXY, HTTPS_PROXY and ALL_PROXY for the private loopback check.",
				);
				return;
			}
			if (!target.success || !token) {
				process.exitCode = usageFailure(
					context,
					"doctor k8s requires WARREN_API_TOKEN, a context, port, policy file and two distinct test run IDs. See --help.",
				);
				return;
			}
			const checks = await diagnose(target.data, token, kubectl(target.data.context, context.env));
			process.exitCode = report(context, checks);
		});
}

function report(context: CliContext, checks: DoctorCheck[]) {
	if (outputMode(context) !== "pretty") {
		return emitDoctorReport(context, checks).exitCode;
	}
	context.stdio.stdout.write("STATUS  CHECK                 ACTION\n");
	for (const row of checks) {
		context.stdio.stdout.write(
			`${row.ok ? "PASS" : "FAIL"}    ${row.name.padEnd(22)}${row.hint ?? ""}\n`,
		);
	}
	return checks.every((row) => row.ok) ? 0 : 1;
}
