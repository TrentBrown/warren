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
const WORKLOAD_FIELDS = new Set(["workloads", "hostFinalization", "handback", "parks"]);

function isRunId(value) {
	return typeof value === "string" && RUN.test(value);
}

// Keep the enclosing role through array and keyed wrappers. Workflow and
// checkpoint runId fields name the retained GateReeve run, not a worker.
function childRole(role, key) {
	if (role === "lifecycle") {
		if (key === "active" || key === "checkpoint") return key;
		if (WORKLOAD_FIELDS.has(key)) return "workload";
	}
	if (role === "checkpoint" && key === "writer") return "workload";
	if (role === "workflow" && key === "handback") return "workload";
	return role;
}

function namesWorker(role, key) {
	return role === "active" || (role === "workload" && RUN_KEYS.has(key));
}

// Collect claims before rejecting a malformed history. A claim can dispute
// ownership but never establish it. Only active names a worker directly.
function collectClaims({ lifecycle, workflow, correlation }) {
	const pending = [
		[lifecycle, "lifecycle"],
		[workflow, "workflow"],
		[correlation, "workload"],
	];
	const claims = new Set();
	while (pending.length) {
		const [item, role] = pending.pop();
		if (!item || typeof item !== "object") continue;
		for (const [key, value] of Object.entries(item)) {
			if (CONTENT.has(key)) continue;
			const child = childRole(role, key);
			if (value && typeof value === "object") pending.push([value, child]);
			else if (namesWorker(child, key) && isRunId(value)) claims.add(value);
		}
	}
	return claims;
}

function registerClaims(record, trackHistory) {
	const claims = collectClaims(record);
	trackHistory(claims);
	const { lifecycle } = record;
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
	if (parks === undefined)
		return { reason: "GateReeve omitted park history. Decision state needs manual attention" };
	check(Array.isArray(parks), MANUAL);
	const seen = new Set();
	let reason;
	for (const park of parks) {
		verifyPark(park, binding, workloadIds);
		check(!seen.has(park.parkId), MANUAL);
		seen.add(park.parkId);
		// Later records, answers and attempted effects do not prove closure.
		if (park.needsT3 && !validClosure(park.closed)) reason = "Park needs manual attention";
	}
	return { reason, latest: parks.at(-1) };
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
