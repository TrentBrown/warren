#!/usr/bin/env node
// Reconcile one complete operator snapshot. Never open the local index, grant or ledger files.
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

const RUN = /^run_[0-9a-hjkmnp-tv-z]{12}$/;
const WORKFLOW = /^wf-[a-f0-9]{32}$/;
const STATUS = new Set([
	"running",
	"parked",
	"recorded-ready-pr",
	"blocked-ci",
	"awaiting-ci",
	"cancelled",
	"not-ready",
]);
const present = (value) => typeof value === "string" && value.trim().length > 0;

class ReadError extends Error {}

function check(condition, reason) {
	if (!condition) throw new ReadError(reason);
}

// Command output can include authority, prompts and operator paths. Only report known errors.
function read(command, args) {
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

function snapshot(parent) {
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
			RUN.test(worker?.id) && typeof worker.id === "string" && !ids.has(worker.id),
			"Invalid or duplicate worker ID",
		);
		ids.add(worker.id);
	}
	return data;
}

function detail(id, parent) {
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

function classify(worker, parent, groups, report) {
	const run = detail(worker.id, parent);
	if (run.deliveryMode === "standard") {
		const { id, state, attention, failureReason, prUrl } = worker;
		check(
			present(state) && Array.isArray(attention) && attention.every(present),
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
	groups
		.get(run.workflowId)
		.set(run.id, {
			deliveryMode: run.deliveryMode,
			projectId: run.projectId,
			workflowId: run.workflowId,
		});
}

function verifyWorkloads(admission, lifecycle, group) {
	const workloads = lifecycle.workloads;
	check(
		Array.isArray(workloads) &&
			workloads.length &&
			workloads.length === new Set(workloads.map((w) => w.runId)).size,
		"Missing or duplicate workload association",
	);
	check(!group || group.size === workloads.length, "Warren and ledger workload counts differ");
	const { projectId, instanceId } = admission.warren;
	check(present(projectId) && present(instanceId), "Missing admitted Warren identity");
	for (const { runId, projectId: project, instanceId: instance } of workloads) {
		check(
			typeof runId === "string" &&
				RUN.test(runId) &&
				project === projectId &&
				instance === instanceId,
			"Invalid ledger workload identity",
		);
		// Only an explicit, untagged admission permits looking outside the parent snapshot.
		const run = group ? group.get(runId) : detail(runId, null);
		check(
			run?.deliveryMode === "governed" &&
				run.projectId === projectId &&
				(run.workflowId === admission.workflowId || (!group && run.workflowId === null)),
			"Missing or conflicting governed run",
		);
	}
	return workloads.at(-1).runId;
}

function pendingDecision(lifecycle, runId) {
	const park = Array.isArray(lifecycle.parks) && lifecycle.parks.at(-1);
	check(park, "Parked without a current decision record");
	check(
		park.answer === null && park.effect === null && park.closed === null,
		"Park already answered, closed or awaiting reconciliation",
	);
	check(park.needsT3 === false, "Park needs manual attention");
	const { parkId, replacements, record } = park;
	check(
		present(parkId) &&
			parkId === record?.parkId &&
			Number.isSafeInteger(replacements) &&
			replacements >= 0,
		"Invalid park identity",
	);
	const { question, options, recommended, context } = record;
	check(
		context?.workflowId === lifecycle.workflowId &&
			context.runId === runId &&
			present(context.checkpointId) &&
			context.checkpointId === lifecycle.checkpoint?.checkpointId,
		"Park belongs to a different workload or checkpoint",
	);
	check(
		present(question) &&
			Array.isArray(options) &&
			options.length &&
			options.every((o) => present(o?.id) && present(o.label)) &&
			new Set(options.map((o) => o.id)).size === options.length &&
			options.some((o) => o.id === recommended?.option) &&
			present(recommended.reason),
		"Incomplete park question or recommendation",
	);
	return {
		parkId,
		replacements,
		question,
		options: options.map(({ id, label }) => ({ id, label })),
		recommended: { option: recommended.option, reason: recommended.reason },
	};
}

function reconcile(workflowId, group, parent, ledger) {
	const { admission, lifecycle, workflow } = read("gatereeve", [
		"warren",
		"status",
		workflowId,
		...ledger,
	]);
	check(
		admission?.workflowId === workflowId &&
			lifecycle?.workflowId === workflowId &&
			present(admission.admissionId) &&
			admission.admissionId === lifecycle.admissionId,
		"Conflicting workflow or admission identity",
	);
	check(
		group ? admission.coordinatorId === parent : !Object.hasOwn(admission, "coordinatorId"),
		"Coordinator conflicts with admission or explicit legacy request",
	);
	const runId = verifyWorkloads(admission, lifecycle, group);
	check(present(lifecycle.checkpoint?.checkpointId), "Missing GateReeve checkpoint");
	const status = workflow?.status;
	check(STATUS.has(status), "GateReeve status missing or unknown");
	check(
		lifecycle.pending === null &&
			lifecycle.cancelled === (status === "cancelled") &&
			(lifecycle.active === null
				? status !== "running"
				: lifecycle.active === runId && ["running", "cancelled"].includes(status)),
		"Pending dispatch or conflicting active workload",
	);
	const prUrl = workflow.pullRequest?.url ?? null;
	check(prUrl === null || present(prUrl), "Invalid PR URL");
	check(status !== "recorded-ready-pr" || prUrl, "Recorded PR has no URL");
	const decision = status === "parked" ? pendingDecision(lifecycle, runId) : null;
	return { row: { workflowId, runId, status, prUrl, decision }, workloads: lifecycle.workloads };
}

function recover(parent, legacy, ledger) {
	const report = { coordinatorId: parent, ordinary: [], workflows: [], legacy: [], unresolved: [] };
	function attempt(identity, fn) {
		try {
			return fn();
		} catch (error) {
			const reason = error instanceof ReadError ? error.message : "Malformed operator response";
			report.unresolved.push({
				...identity,
				reason,
				action: "Refresh the full report before acting",
			});
		}
	}
	const data = attempt({ coordinatorId: parent }, () => snapshot(parent));
	if (!data) return report;
	report.cursor = data.cursor;
	const groups = new Map();
	for (const worker of data.runs) {
		attempt({ runId: worker.id }, () => classify(worker, parent, groups, report));
	}
	const explicit = [];
	for (const workflowId of new Set([...groups.keys(), ...legacy])) {
		const group = groups.get(workflowId);
		const result = attempt({ workflowId }, () => reconcile(workflowId, group, parent, ledger));
		if (!result) continue;
		if (group) report.workflows.push(result.row);
		else explicit.push(result);
	}
	// A pre-tag Warren run can have a null workflow ID. Two explicit histories
	// naming that same run are ambiguous, even if their latest runs differ.
	const seen = new Set();
	const conflicts = new Set();
	for (const { workloads } of explicit) {
		for (const { runId } of workloads) {
			if (seen.has(runId)) conflicts.add(runId);
			seen.add(runId);
		}
	}
	for (const { row, workloads } of explicit) {
		attempt({ workflowId: row.workflowId }, () => {
			check(
				!workloads.some((w) => conflicts.has(w.runId)),
				"Conflicting legacy workload histories",
			);
			report.legacy.push(row);
		});
	}
	return report;
}

function main() {
	const { positionals, values } = parseArgs({
		allowPositionals: true,
		options: {
			"ledger-root": { type: "string" },
			legacy: { type: "string", multiple: true, default: [] },
		},
	});
	const [parent] = positionals;
	const root = values["ledger-root"];
	check(
		positionals.length === 1 &&
			/^crd_[0-9a-hjkmnp-tv-z]{12}$/.test(parent) &&
			values.legacy.every((id) => WORKFLOW.test(id)) &&
			(root === undefined || present(root)),
		"Invalid arguments",
	);
	const report = recover(parent, values.legacy, root ? ["--ledger-root", root] : []);
	console.log(JSON.stringify(report));
	if (report.unresolved.length) process.exitCode = 1;
}

try {
	main();
} catch {
	console.error(
		"usage: recover.mjs <coordinator-id> [--ledger-root <directory>] [--legacy <workflow-id>]...",
	);
	process.exitCode = 2;
}
