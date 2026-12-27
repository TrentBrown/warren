// Read only the CLI projections needed by the coordinator report.
import { spawnSync } from "node:child_process";

import {
	ATTENTION_REASONS,
	COORDINATOR_CURSOR_PREFIX,
	COORDINATOR_WORKER_LIMIT,
	PULL_REQUEST_LIFECYCLES,
	RUN_FAILURE_REASONS,
	RUN_STATES,
} from "./wire.mjs";

export const RUN = /^run_[0-9a-hjkmnp-tv-z]{12}$/;
export const WORKFLOW = /^wf-[a-f0-9]{32}$/;
export const present = (value) => typeof value === "string" && value.trim().length > 0;

export class ReadError extends Error {}

export function readFailure(error) {
	return error instanceof ReadError ? error.message : "Malformed operator response";
}

export function check(condition, reason) {
	if (!condition) throw new ReadError(reason);
}

// Command output can include authority, prompts and operator paths. Only report known errors.
export function read(command, args) {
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

// c1 cursors contain one eight-byte fingerprint per worker in the full snapshot.
function validCursor(cursor, total) {
	if (
		!present(cursor) ||
		!cursor.startsWith(COORDINATOR_CURSOR_PREFIX) ||
		total > COORDINATOR_WORKER_LIMIT
	)
		return false;
	const payload = cursor.slice(COORDINATOR_CURSOR_PREFIX.length);
	const bytes = Buffer.from(payload, "base64url");
	return bytes.length === total * 8 && bytes.toString("base64url") === payload;
}

export function validLink(value) {
	if (!present(value) || !/^https?:\/\//.test(value) || /\s/.test(value)) return false;
	try {
		const url = new URL(value);
		return Boolean(url.hostname) && !url.username && !url.password;
	} catch {
		return false;
	}
}

export function snapshot(parent) {
	const data = read("warren", ["runs", "--parent", parent]);
	check(
		data?.coordinatorId === parent &&
			Array.isArray(data.runs) &&
			data.runs.length === data.total &&
			validCursor(data.cursor, data.total),
		"Incomplete or mismatched coordinator listing",
	);
	const ids = new Set();
	for (const worker of data.runs) {
		check(
			typeof worker?.id === "string" && RUN.test(worker.id) && !ids.has(worker.id),
			"Invalid or duplicate worker ID",
		);
		ids.add(worker.id);
	}
	return data;
}

export function detail(id, parent) {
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

// Validate the operator projection before an empty attention list can give an all-clear.
function ordinarySummary(worker) {
	const { state, attention, failureReason, prState, prUrl } = worker;
	check(
		RUN_STATES.includes(state) &&
			(prState === null || PULL_REQUEST_LIFECYCLES.includes(prState)) &&
			(failureReason === null ||
				(state === "failed" && RUN_FAILURE_REASONS.includes(failureReason))) &&
			(prUrl === null || validLink(prUrl)),
		"Invalid ordinary worker summary",
	);
	const ready = state === "succeeded" && prState === "open";
	check(
		attention.includes("failed") === (state === "failed") &&
			attention.includes("pr_ready") === ready &&
			(!ready || prUrl) &&
			(!attention.includes("stalled") || ["queued", "running"].includes(state)),
		"Invalid ordinary worker attention",
	);
}

export function classify(worker, parent, groups, report) {
	check(
		Array.isArray(worker.attention) &&
			worker.attention.every((reason) => ATTENTION_REASONS.includes(reason)) &&
			new Set(worker.attention).size === worker.attention.length,
		"Invalid parent attention list",
	);
	const run = detail(worker.id, parent);
	check(
		(worker.projectId === null || present(worker.projectId)) && worker.projectId === run.projectId,
		"Missing or conflicting Warren project ID",
	);
	if (run.deliveryMode === "standard") {
		ordinarySummary(worker);
		const { id, state, attention, failureReason, prUrl } = worker;
		report.ordinary.push({ id, state, attention, failureReason, prUrl });
		return;
	}
	check(
		run.deliveryMode === "governed" && WORKFLOW.test(run.workflowId),
		"Missing delivery mode or invalid governed workflow ID",
	);
	if (!groups.has(run.workflowId)) groups.set(run.workflowId, new Map());
	groups.get(run.workflowId).set(run.id, {
		deliveryMode: run.deliveryMode,
		projectId: run.projectId,
		workflowId: run.workflowId,
	});
}
