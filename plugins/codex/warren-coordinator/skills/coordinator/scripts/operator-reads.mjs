// Read only the CLI projections needed by the coordinator report.
import { spawnSync } from "node:child_process";

export const RUN = /^run_[0-9a-hjkmnp-tv-z]{12}$/;
export const WORKFLOW = /^wf-[a-f0-9]{32}$/;
export const present = (value) => typeof value === "string" && value.trim().length > 0;

export class ReadError extends Error {}

export function check(condition, reason) {
	if (!condition) throw new ReadError(reason);
}

// Command output can include authority, prompts and operator paths. Only report known errors.
export function read(command, args) {
	const result = spawnSync(command, [...args, "--json"], {
		encoding: "utf8",
		timeout: 30000,
		killSignal: "SIGKILL",
		maxBuffer: 16 * 1024 * 1024,
		stdio: ["ignore", "pipe", "ignore"],
	});
	const name = command === "warren" ? `warren ${args[0]}` : "gatereeve warren status";
	check(!result.error && result.status === 0, `${name} unavailable or failed`);
	let record;
	try {
		record = JSON.parse(result.stdout);
	} catch {
		throw new ReadError(`${name} returned invalid JSON`);
	}
	if (command !== "warren") return record;
	check(
		record?.schema === "warren.cli/v1" && record.command === args[0] && record.type === "result",
		`${name} returned no result`,
	);
	return record.data;
}

export function snapshot(parent) {
	const data = read("warren", ["runs", "--parent", parent]);
	check(
		data?.coordinatorId === parent &&
			Array.isArray(data.runs) &&
			data.runs.length === data.total &&
			present(data.cursor),
		"Incomplete or mismatched coordinator listing",
	);
	const ids = new Set();
	for (const worker of data.runs) {
		check(
			typeof worker?.id === "string" && RUN.test(worker.id) && !ids.has(worker.id),
			"Invalid or duplicate worker ID",
		);
		ids.add(worker.id);
	}
	return data;
}

export function detail(id, parent) {
	const run = read("warren", ["show", id]);
	check(
		run?.id === id && run.coordinatorId === parent,
		"Missing or conflicting Warren coordinator or run ID",
	);
	check(
		run.workflowId === null || present(run.workflowId),
		"Missing workflow field in operator detail",
	);
	return run;
}

export function classify(worker, parent, groups, report) {
	const run = detail(worker.id, parent);
	if (run.deliveryMode === "standard") {
		const { id, state, attention, failureReason, prUrl } = worker;
		check(
			present(state) &&
				Array.isArray(attention) &&
				attention.every(present) &&
				(failureReason == null || present(failureReason)) &&
				(prUrl == null || present(prUrl)),
			"Invalid ordinary worker summary",
		);
		report.ordinary.push({ id, state, attention, failureReason, prUrl });
		return;
	}
	check(
		run.deliveryMode === "governed" && WORKFLOW.test(run.workflowId),
		"Missing delivery mode or invalid governed workflow ID",
	);
	if (!groups.has(run.workflowId)) groups.set(run.workflowId, new Map());
	groups.get(run.workflowId).set(run.id, {
		deliveryMode: run.deliveryMode,
		projectId: run.projectId,
		workflowId: run.workflowId,
	});
}
