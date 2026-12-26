// Identity checks apply to the entire ledger history. Only the latest park can
// supply an answerable decision. Historical checkpoints may differ from today's.
import { check, present } from "./operator-reads.mjs";

const MANUAL = "Unreadable park history needs manual attention";

// Even a malformed singleton can dispute a claim. Validate the collections
// separately after all run IDs have reached the cross-workflow check.
function rows(value) {
	return Array.isArray(value) ? value : [value];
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

function verifyPark(park, workflowId) {
	const context = park?.record?.context;
	check(
		context?.workflowId === workflowId &&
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
		workflowId,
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

function verifyParks({ parks = [], workflowId }) {
	check(Array.isArray(parks), MANUAL);
	const seen = new Set();
	for (const park of parks) {
		verifyPark(park, workflowId);
		check(!seen.has(park.parkId), MANUAL);
		seen.add(park.parkId);
	}
	const latest = parks.at(-1);
	if (latest && !latest.closed && !latest.answer && !latest.effect) {
		check(!latest.needsT3, "Park needs manual attention");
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
	const park = verifyParks(lifecycle);
	check(
		Array.isArray(lifecycle.workloads) && Array.isArray(correlation),
		"Missing workload history or malformed correlation",
	);
	const identity = { workflowId, admissionId: admission.admissionId };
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
				proof.workflowId === workflowId && proof.runId === worker.runId,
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
	if (authority !== undefined) {
		check(
			present(authority) &&
				workflow?.runId === authority &&
				agrees(lifecycle.checkpoint, { runId: authority }) &&
				correlation.every((event) => agrees(event, { workflowRunId: authority })),
			"Conflicting retained workflow run",
		);
	}
	return park;
}
