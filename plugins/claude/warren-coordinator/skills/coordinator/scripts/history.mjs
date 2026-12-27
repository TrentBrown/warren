// Identity checks apply to the entire ledger history. Only the latest park can
// supply an answerable decision. Historical checkpoints may differ from today's.
import { check, present } from "./operator-reads.mjs";
import { registerClaims } from "./workload-claims.mjs";

const MANUAL = "Unreadable park history needs manual attention";

function agrees(item, expected) {
	return Object.entries(expected).every(
		([key, value]) => item?.[key] === undefined || item[key] === value,
	);
}

function verifyPark(park, binding, workloadIds) {
	const context = park?.record?.context;
	check(
		context?.workflowId === binding.workflowId &&
			workloadIds.has(context.runId) &&
			present(context.checkpointId) &&
			typeof park.needsT3 === "boolean" &&
			[park.closed, park.answer, park.effect].every(
				(value) => value === null || (value && typeof value === "object" && !Array.isArray(value)),
			),
		MANUAL,
	);
	const { parkId, replacements, record } = park;
	const identity = {
		...binding,
		runId: context.runId,
		checkpointId: context.checkpointId,
		parkId,
		replacements,
	};
	check(
		present(parkId) &&
			/^sha256:[0-9a-f]{64}$/.test(parkId) &&
			parkId === record.parkId &&
			Number.isSafeInteger(replacements) &&
			replacements >= 0 &&
			[park, record, context].every((item) => agrees(item, identity)),
		MANUAL,
	);
}

// GateReeve writes UTC timestamps with toISOString. Round-trip the exact form
// to reject permissive parsing and calendar rollovers such as February 30.
function validClosure(closed) {
	if (!present(closed?.reason) || !present(closed.at)) return false;
	const date = new Date(closed.at);
	return Number.isFinite(date.getTime()) && date.toISOString() === closed.at;
}

// A separate failure can invalidate the row, but cannot clear an escalation.
// Later records, answers and attempted effects do not prove closure.
export function escalationWarning(parks) {
	if (Array.isArray(parks) && parks.some((p) => p?.needsT3 === true && !validClosure(p.closed)))
		return "Park needs manual attention";
}

function verifyParks({ parks }, binding, workloadIds) {
	// GateReeve may omit this field before the first park. A partial read
	// with a missing history looks identical, so keep that uncertainty.
	if (parks === undefined)
		return { reason: "GateReeve omitted park history. Decision state needs manual attention" };
	check(Array.isArray(parks), MANUAL);
	const seen = new Set();
	for (const park of parks) {
		verifyPark(park, binding, workloadIds);
		check(!seen.has(park.parkId), MANUAL);
		seen.add(park.parkId);
	}
	return { latest: parks.at(-1) };
}

export function verifyHistory(record, workflowId, trackHistory) {
	// The overlap scan ignores malformed IDs. Each structured reference must still
	// name an admitted workload, even when it cannot dispute another workflow.
	const workloadIds = registerClaims(record, trackHistory);
	const { admission, lifecycle, workflow, correlation = [] } = record;
	check(
		admission?.workflowId === workflowId &&
			lifecycle?.workflowId === workflowId &&
			present(admission.admissionId) &&
			admission.admissionId === lifecycle.admissionId,
		"Conflicting workflow or admission identity",
	);
	const identity = { workflowId, admissionId: admission.admissionId };
	const history = verifyParks(lifecycle, identity, workloadIds);
	check(
		Array.isArray(lifecycle.workloads) && Array.isArray(correlation),
		"Missing workload history or malformed correlation",
	);
	for (const ref of [lifecycle.hostFinalization, lifecycle.checkpoint?.writer]) {
		check(ref == null || workloadIds.has(ref.runId), "Invalid workload reference");
	}
	const references = [
		record,
		workflow,
		lifecycle.handback,
		workflow?.handback,
		lifecycle.checkpoint,
		lifecycle.checkpoint?.writer,
		lifecycle.hostFinalization,
		...lifecycle.workloads,
		...correlation,
	];
	check(
		references.every((item) => agrees(item, identity)),
		"Conflicting workflow reference",
	);
	for (const worker of lifecycle.workloads) {
		const proof = worker?.delivery?.proof;
		if (proof)
			check(
				proof.workflowId === workflowId && proof.runId === worker.runId && agrees(proof, identity),
				"Conflicting delivery workload",
			);
	}
	for (const event of correlation) {
		check(
			workloadIds.has(event?.warrenRunId) &&
				event.workflowId === workflowId &&
				agrees(event, {
					projectId: admission.warren.projectId,
					instanceId: admission.warren.instanceId,
				}),
			"Invalid workload correlation",
		);
	}
	// The retained GateReeve run is distinct from a Warren workload.
	const authority = admission.preparation?.authority?.runId;
	const ids = [
		authority,
		workflow?.runId,
		lifecycle.checkpoint?.runId,
		...correlation.map((event) => event.workflowRunId),
	].filter((id) => id !== undefined);
	check(
		(authority === undefined || workflow?.runId === authority) &&
			ids.every((id) => present(id) && id === ids[0]),
		"Conflicting retained workflow run",
	);
	return history;
}
