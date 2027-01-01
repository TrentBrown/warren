import { RUN_WORKER_NOTIFICATION } from "../../core/wire.ts";
import type { Repos } from "../../db/repos/index.ts";
import type { RunRow } from "../../db/schema.ts";
import type { RunEventBroker } from "../../runs/events.ts";
import type { LifecycleStreamBroker } from "../../runs/lifecycle-stream.ts";
import { tryParse } from "../k8s/log-parse.ts";
import { podNameForRun } from "../k8s/pod-name.ts";
import { type WorkerApi, WorkerApiResponseError } from "./client.ts";

function usage(id: string, body: unknown) {
	const metric = body as {
		metadata?: { name?: string };
		containers?: { name: string; usage: { memory: string; cpu: string } }[];
	};
	if (metric?.metadata?.name !== podNameForRun(id)) return null;
	const sample = metric.containers?.find((c) => c.name === "agent")?.usage;
	const quantity = /^\d{1,16}(?:\.\d{1,9})?(?:[numkMGT]|[KMGT]i)?$/;
	if (
		!sample ||
		![sample.cpu, sample.memory].every((v) => typeof v === "string" && quantity.test(v))
	)
		return null;
	return { cpu: sample.cpu, memory: sample.memory };
}

// Terminal stream readers may have disconnected by the time cleanup finishes.
// Return the latest recorded observation alongside the durable run detail.
export async function workerStatus(id: string, repos: Repos, row?: RunRow) {
	const assignment = row?.renderedAgentJson as { assignment?: string; phase?: string } | undefined;
	const events = (await repos.events.listByRun(id)).reverse();
	const latest = (kind: string) => events.find((e) => e.kind === kind)?.payloadJson;
	const phase = latest("worker.phase") as { phase: string } | undefined;
	const resources = latest("worker.resources") as { usage: ReturnType<typeof usage> } | undefined;
	return {
		remoteFixture: true,
		runtimeBackend: "k8s",
		workerPhase: assignment?.assignment ? assignment.phase : (phase?.phase ?? null),
		workerUsage: resources?.usage ?? null,
	};
}

export class WorkerHistory {
	constructor(
		private readonly id: string,
		private readonly repos: Repos,
		private readonly broker: RunEventBroker,
		private readonly stream?: LifecycleStreamBroker,
	) {}
	// Invalidate shared run lists after a durable transition. Publishing to the
	// notification stream directly avoids invoking local forge and seed handlers.
	notify({ state, reapedAt, failureReason }: RunRow) {
		const hook =
			reapedAt && failureReason !== "spawn_failed"
				? RUN_WORKER_NOTIFICATION.removed
				: RUN_WORKER_NOTIFICATION.state;
		this.stream?.publish({ runId: this.id, hook, state, ts: new Date().toISOString() });
	}
	async record(kind: string, payload: object, once = false) {
		const events = await this.repos.events.listByRun(this.id);
		const match = events.filter((e) => e.kind === kind);
		const value = JSON.stringify(payload);
		if ((once ? match : match.slice(-1)).some((e) => JSON.stringify(e.payloadJson) === value))
			return;
		const row = await this.repos.events.append({
			runId: this.id,
			ts: new Date().toISOString(),
			kind,
			stream: kind === "text" ? "stdout" : "system",
			origin: "warren",
			payload,
		});
		this.broker.publish(this.id, row);
	}
	cleanupPending(error: unknown) {
		const detail =
			error instanceof WorkerApiResponseError ? { reason: "delete request failed" } : {};
		return this.record("worker.cleanup", { state: "delete pending", ...detail }, true);
	}
	async sample(api: WorkerApi) {
		const [logs, metrics] = await Promise.all([
			api.logs().catch(() => null),
			api
				.metrics()
				.then((body) => usage(this.id, body))
				.catch(() => null),
		]);
		await this.record("worker.resources", { usage: metrics, logsAvailable: logs !== null });
		for (const line of logs?.split("\n") ?? []) {
			const event = tryParse(line);
			const text = (event?.payload as { text?: unknown } | undefined)?.text;
			if (
				event?.origin === "warren" &&
				event.kind === "text" &&
				(text === `synthetic started ${this.id}` || text === `synthetic committed ${this.id}`)
			) {
				await this.record("text", { text }, true);
			}
		}
	}
}
