// GateReeve owns workflow identity, workload order and pending decisions.
import { escalationWarning, verifyHistory } from "./history.mjs";
import { check, detail, present, RUN, read, readFailure, validLink } from "./operator-reads.mjs";

const STATUS = new Set([
	"running",
	"parked",
	"recorded-ready-pr",
	"blocked-ci",
	"awaiting-ci",
	"cancelled",
	"not-ready",
]);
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

function pendingDecision(lifecycle, runId, park, status) {
	if (status !== "parked") return null;
	check(park, "Parked without a current decision record");
	check(
		park.answer === null && park.effect === null && park.closed === null,
		"Park already answered, closed or awaiting reconciliation",
	);
	const { parkId, replacements, record } = park;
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

function verifyHandback(lifecycle, workflow, runId) {
	for (const handback of [lifecycle.handback, workflow.handback]) {
		if (handback == null) continue;
		check(
			handback.runId === runId &&
				handback.checkpointId === lifecycle.checkpoint.checkpointId &&
				["parked", "cancelled"].includes(workflow.status),
			"Conflicting workflow handback",
		);
	}
}

function verifyWorkflow(record, workflowId, group, parent, trackHistory) {
	const { admission, lifecycle, workflow } = record;
	const history = verifyHistory(record, workflowId, trackHistory);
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
	verifyHandback(lifecycle, workflow, runId);
	return { runId, status, history };
}

function verifiedLink(workflow) {
	const prUrl = workflow.pullRequest?.url ?? null;
	check(workflow.pullRequest == null || validLink(prUrl), "Invalid PR URL");
	check(workflow.status !== "recorded-ready-pr" || prUrl, "Recorded PR has no URL");
	return prUrl;
}

export function reconcile(workflowId, group, parent, ledger, trackHistory) {
	const record = read("gatereeve", ["warren", "status", workflowId, ...ledger]);
	const { lifecycle, workflow } = record;
	const result = { row: { workflowId }, reason: escalationWarning(lifecycle?.parks) };
	// Only retain fields after their checks pass. The caller still checks every
	// validated workload for overlap before releasing even a partial row.
	try {
		const { runId, status, history } = verifyWorkflow(record, workflowId, group, parent, trackHistory);
		result.workloads = lifecycle.workloads;
		result.row = { workflowId, runId, status };
		result.reason ??= history.reason;
		result.row.prUrl = verifiedLink(workflow);
		if (!result.reason)
			result.row.decision = pendingDecision(lifecycle, runId, history.latest, status);
	} catch (error) {
		result.reason = [result.reason, readFailure(error)].filter(Boolean).join(". ");
	}
	return result;
}
