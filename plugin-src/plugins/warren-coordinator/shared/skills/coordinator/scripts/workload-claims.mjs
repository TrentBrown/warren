import { check, RUN } from "./operator-reads.mjs";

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

export function registerClaims(record, trackHistory) {
	const claims = collectClaims(record);
	trackHistory(claims);
	const { lifecycle } = record;
	const workers = Array.isArray(lifecycle?.workloads) ? lifecycle.workloads : [];
	const workloadIds = new Set(workers.map((w) => w?.runId).filter(isRunId));
	for (const id of claims) check(workloadIds.has(id), "Run outside admitted workload history");
	return workloadIds;
}
