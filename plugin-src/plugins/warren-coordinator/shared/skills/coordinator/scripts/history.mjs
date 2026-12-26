// Identity checks apply to the entire ledger history. Only the latest park can
// supply an answerable decision. Historical checkpoints may differ from today's.
import { check, present } from "./operator-reads.mjs";

const MANUAL = "Unreadable park history needs manual attention";

// A malformed singleton or keyed collection can still dispute a claim. Validate the collections
// separately after all run IDs have reached the cross-workflow check.
function rows(value) {
	if (Array.isArray(value)) return value;
	return value && typeof value === "object" ? [value, ...Object.values(value)] : [];
}

function registerClaims({ lifecycle, workflow, correlation }, trackHistory) {
	const workloads = new Set(rows(lifecycle?.workloads).map((w) => w?.runId));
	const claims = new Set(workloads);
	claims.add(lifecycle?.active);
	claims.add(lifecycle?.hostFinalization?.runId);
	for (const worker of rows(lifecycle?.workloads)) claims.add(worker?.delivery?.proof?.runId);
	claims.add(lifecycle?.handback?.runId);
	claims.add(workflow?.handback?.runId);
	claims.add(lifecycle?.checkpoint?.writer?.runId);
	for (const event of rows(correlation)) claims.add(event?.warrenRunId);
	for (const park of rows(lifecycle?.parks)) {
		claims.add(park?.record?.context?.runId);
		claims.add(park?.record?.runId);
		claims.add(park?.runId);
	}
	claims.delete(null);
	claims.delete(undefined);
	trackHistory(claims);
	for (const id of claims) check(workloads.has(id), "Run outside admitted workload history");
}

function agrees(item, expected) {
	return Object.entries(expected).every(
		([key, value]) => item?.[key] === undefined || item[key] === value,
	);
}

function verifyPark(park, binding) {
	const context = park?.record?.context;
	check(
		context?.workflowId === binding.workflowId &&
			present(context.runId) &&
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

function verifyParks({ parks = [] }, binding) {
	check(Array.isArray(parks), MANUAL);
	const seen = new Set();
	for (const park of parks) {
		verifyPark(park, binding);
		check(!seen.has(park.parkId), MANUAL);
		seen.add(park.parkId);
	}
	const latest = parks.at(-1);
	// An answer or attempted effect is not proof that an escalation was cleared.
	if (latest?.needsT3) {
		const closed = latest.closed;
		check(
			present(closed?.reason) && present(closed.at) && Number.isFinite(Date.parse(closed.at)),
			"Park needs manual attention",
		);
	}
	return latest;
}

export function verifyHistory(record, workflowId, trackHistory) {
	registerClaims(record, trackHistory);
	const { admission, lifecycle, workflow, correlation = [] } = record;
	check(
		admission?.workflowId === workflowId &&
			lifecycle?.workflowId === workflowId &&
			present(admission.admissionId) &&
			admission.admissionId === lifecycle.admissionId,
		"Conflicting workflow or admission identity",
	);
	const identity = { workflowId, admissionId: admission.admissionId };
	const park = verifyParks(lifecycle, identity);
	check(
		Array.isArray(lifecycle.workloads) && Array.isArray(correlation),
		"Missing workload history or malformed correlation",
	);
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
			present(event?.warrenRunId) &&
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
	return park;
}
