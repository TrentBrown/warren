#!/usr/bin/env node
// Reconcile one complete operator snapshot. Never open the local index, grant or ledger files.
import { parseArgs } from "node:util";
import { check, classify, present, readFailure, snapshot, WORKFLOW } from "./operator-reads.mjs";
import { reconcile } from "./reconcile.mjs";

function recover(parent, legacy, ledger) {
	const report = { coordinatorId: parent, ordinary: [], workflows: [], legacy: [], unresolved: [] };
	function unresolved(identity, reason) {
		report.unresolved.push({
			...identity,
			reason,
			action: "Refresh the full report before acting",
		});
	}
	function attempt(identity, fn) {
		try {
			return fn();
		} catch (error) {
			unresolved(identity, readFailure(error));
		}
	}
	const data = attempt({ coordinatorId: parent }, () => snapshot(parent));
	if (!data) return report;
	// Keep independent verified rows even when the aggregate attention count is stale.
	attempt({ coordinatorId: parent }, () =>
		check(
			data.needsAttention ===
				data.runs.filter((worker) => Array.isArray(worker.attention) && worker.attention.length > 0)
					.length,
			"Inconsistent coordinator attention count",
		),
	);
	report.cursor = data.cursor;
	const groups = new Map();
	for (const worker of data.runs) {
		attempt({ runId: worker.id }, () => classify(worker, parent, groups, report));
	}
	// Parent membership is positive evidence even when the detail read fails.
	const parentIds = new Set(data.runs.map((worker) => worker.id));
	const seen = new Set();
	const conflicts = new Set();
	function trackHistory(ids) {
		for (const id of ids) {
			if (seen.has(id)) conflicts.add(id);
			seen.add(id);
		}
	}
	const candidates = [];
	for (const workflowId of new Set([...groups.keys(), ...legacy])) {
		const group = groups.get(workflowId);
		const result = attempt({ workflowId }, () =>
			reconcile(workflowId, group, parent, ledger, trackHistory),
		);
		if (!result) continue;
		candidates.push(result);
	}
	function reportCandidate({ row, workloads, reason }) {
		if (!workloads) return unresolved({ workflowId: row.workflowId }, reason);
		const tagged = groups.has(row.workflowId);
		if (workloads.some((w) => conflicts.has(w.runId) || (!tagged && parentIds.has(w.runId)))) {
			const conflict = "Conflicting workload histories";
			return unresolved({ workflowId: row.workflowId }, reason ? `${reason}. ${conflict}` : conflict);
		}
		if (reason) unresolved({ ...row, legacy: !tagged }, reason);
		else (tagged ? report.workflows : report.legacy).push(row);
	}
	// Resolve overlaps only after reading every history, independent of order.
	for (const candidate of candidates) reportCandidate(candidate);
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
