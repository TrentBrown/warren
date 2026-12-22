import type { V1Pod } from "@kubernetes/client-node";
import { ValidationError } from "../../core/errors.ts";
import { isTerminalRunState } from "../../core/wire.ts";
import type { RunRow } from "../../db/schema.ts";
import type { WorkerApi } from "./client.ts";
import type { WorkerFinalization } from "./finalization.ts";
import { descriptor, type WorkerIdentity } from "./identity.ts";
import type { RelayGate } from "./relay/gate.ts";

interface Control {
	identity: WorkerIdentity;
	api: WorkerApi;
	finalization: WorkerFinalization;
	gate: RelayGate | undefined;
	pin: (row: RunRow, pod: V1Pod) => Promise<RunRow>;
	sample: () => Promise<void>;
}

export async function workerReturn(
	control: Control,
	original: RunRow,
	request: { token: string; route: string; exit: number | undefined; body: unknown },
) {
	const { token, route, exit, body } = request;
	const { identity, api, gate } = control;
	const row = identity.check(original);
	if (isTerminalRunState(row.state) || !identity.authenticated(row, token))
		throw new ValidationError("Invalid worker");
	gate?.requireRecovery();
	const pod = await api.read();
	if (
		!pod ||
		pod.metadata?.deletionTimestamp ||
		(pod.status?.phase !== "Running" && !(route === "inbox" && pod.status?.phase === "Pending"))
	)
		throw new ValidationError("Worker unavailable");
	const live = await control.pin(row, pod);
	gate?.requireRecovery();
	const reply = await respond(control, live, route, exit, body);
	gate?.requireRecovery();
	gate?.returned();
	return reply;
}

async function respond(
	control: Control,
	row: RunRow,
	route: string,
	exit?: number,
	body?: unknown,
) {
	if (route === "inbox") return { messages: [] };
	const d = descriptor(row);
	if (route === "finalize-intent" && exit !== undefined)
		return control.finalization.intent(row, d, exit);
	if (route !== "finalize-result" || d.exit === undefined)
		throw new ValidationError("Missing worker intent");
	// Final samples must be durable before stream readers see terminal state.
	await control.sample();
	return control.finalization.result(row, d, body);
}
