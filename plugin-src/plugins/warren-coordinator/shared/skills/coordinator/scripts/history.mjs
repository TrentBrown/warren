// Identity checks apply to the entire ledger history. Only the latest park can
// supply an answerable decision. Historical checkpoints may differ from today's.
import { check, present, RUN } from "./operator-reads.mjs";

const MANUAL = "Unreadable park history needs manual attention";

// These fields contain question text, decisions and grants outside the workload history.
const CONTENT = new Set([
	"question",
	"options",
	"recommended",
	"answer",
	"effect",
	"rejections",
	"posts",
	"reports",
	"authority",
	"authorization",
	"authorizes",
	"grant",
	"mandate",
	"evidence",
	"blockers",
]);

const RUN_KEYS = new Set(["runId", "warrenRunId"]);

function isRunId(value) {
	return typeof value === "string" && RUN.test(value);
}

// A malformed array or keyed wrapper can mention several runs, including a
// direct runId beside further references. Collect claims before rejecting a
// malformed history. A claim can dispute ownership but never establish it.
function registerClaims({ lifecycle, workflow, correlation }, trackHistory) {
	const pending = [
		lifecycle?.workloads,
		lifecycle?.hostFinalization,
		lifecycle?.checkpoint?.writer,
		lifecycle?.handback,
		workflow?.handback,
		lifecycle?.parks,
		correlation,
	];
	const claims = new Set();
	const active = lifecycle?.active;
	if (typeof active === "string") claims.add(active);
	else pending.push(active);
	while (pending.length) {
		const item = pending.pop();
		if (!item || typeof item !== "object") continue;
		for (const [key, value] of Object.entries(item)) {
			if (CONTENT.has(key)) continue;
			if (RUN_KEYS.has(key) && isRunId(value)) claims.add(value);
			if (value && typeof value === "object") pending.push(value);
		}
	}
	trackHistory(claims);
	const workers = Array.isArray(lifecycle?.workloads) ? lifecycle.workloads : [];
	const workloadIds = new Set(workers.map((w) => w?.runId).filter(isRunId));
	for (const id of claims) check(workloadIds.has(id), "Run outside admitted workload history");
	return workloadIds;
}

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

function verifyParks({ parks }, binding, workloadIds) {
	// GateReeve may omit this field before the first park. A partial read
	// with a missing history looks identical, so keep that uncertainty.
	if (parks === undefined) return { missing: true };
	check(Array.isArray(parks), MANUAL);
	const seen = new Set();
	for (const park of parks) {
		verifyPark(park, binding, workloadIds);
		check(!seen.has(park.parkId), MANUAL);
		seen.add(park.parkId);
		// Later records, answers and attempted effects do not prove closure.
		if (park.needsT3) check(validClosure(park.closed), "Park needs manual attention");
	}
	return { missing: false, latest: parks.at(-1) };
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
