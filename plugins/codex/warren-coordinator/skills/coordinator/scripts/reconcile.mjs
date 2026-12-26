// GateReeve owns workflow identity, workload order and pending decisions.
import { check, detail, present, RUN, read, validLink } from "./operator-reads.mjs";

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
	if (park && !park.closed && !park.answer && !park.effect) {
		check(park.needsT3 === false, "Park needs manual attention");
	}
	if (status !== "parked") return null;
	check(park, "Parked without a current decision record");
	check(
		park.answer === null && park.effect === null && park.closed === null,
		"Park already answered, closed or awaiting reconciliation",
	);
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

// Register every current Warren run claim before checking the join. The same run
// can appear in several fields of one record, but never in two workflow histories.
function registerClaims(lifecycle, workflow, trackHistory) {
	const park = Array.isArray(lifecycle?.parks) && lifecycle.parks.at(-1);
	const workloads = Array.isArray(lifecycle?.workloads) ? lifecycle.workloads : [];
	const claims = new Set(workloads.map((w) => w?.runId));
	claims.add(lifecycle?.active);
	claims.add(lifecycle?.handback?.runId);
	claims.add(workflow?.handback?.runId);
	claims.add(park?.record?.context?.runId);
	trackHistory(claims);
	return park;
}

function verifyIdentity(record, workflowId) {
	const { admission, lifecycle, workflow } = record;
	check(
		[record, workflow].every(
			(item) => !item || !Object.hasOwn(item, "workflowId") || item.workflowId === workflowId,
		) &&
			admission?.workflowId === workflowId &&
			lifecycle?.workflowId === workflowId &&
			present(admission.admissionId) &&
			admission.admissionId === lifecycle.admissionId,
		"Conflicting workflow or admission identity",
	);
	// The retained GateReeve run is distinct from a Warren workload.
	const authority = admission.preparation?.authority?.runId;
	if (authority !== undefined) {
		check(
			present(authority) &&
				workflow?.runId === authority &&
				(lifecycle.checkpoint?.runId === undefined || lifecycle.checkpoint.runId === authority),
			"Conflicting retained workflow run",
		);
	}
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

export function reconcile(workflowId, group, parent, ledger, trackHistory) {
	const record = read("gatereeve", ["warren", "status", workflowId, ...ledger]);
	const { admission, lifecycle, workflow } = record;
	const park = registerClaims(lifecycle, workflow, trackHistory);
	verifyIdentity(record, workflowId);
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
	const decision = pendingDecision(lifecycle, runId, park, status);
	const prUrl = workflow.pullRequest?.url ?? null;
	check(workflow.pullRequest == null || validLink(prUrl), "Invalid PR URL");
	check(status !== "recorded-ready-pr" || prUrl, "Recorded PR has no URL");
	return { row: { workflowId, runId, status, prUrl, decision }, workloads: lifecycle.workloads };
}
