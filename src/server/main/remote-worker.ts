import type { Repos } from "../../db/repos/index.ts";
import type { RunEventBroker } from "../../runs/events.ts";
import type { LifecycleStreamBroker } from "../../runs/lifecycle-stream.ts";
import { Assignment, watchAssignment } from "../../runtime/remote/assignment.ts";
import { assignmentProfile } from "../../runtime/remote/assignment-link.ts";
import { workerApi } from "../../runtime/remote/client.ts";
import { RemoteWorker } from "../../runtime/remote/controller.ts";
import { WorkerHistory } from "../../runtime/remote/history.ts";
import { WorkerIdentity } from "../../runtime/remote/identity.ts";
import { callbackPort } from "../../runtime/remote/pod.ts";
import { type ControllerConfig, loadProfile } from "../../runtime/remote/profile.ts";
import { receiveDiagnostic } from "../../runtime/remote/relay/callback.ts";
import { channel, listen } from "../../runtime/remote/relay/channel.ts";
import { rehearsalStatus } from "../../runtime/remote/relay/evidence.ts";
import { RelayGate } from "../../runtime/remote/relay/gate.ts";
import { isolatedApi } from "../../runtime/remote/relay/worker-api.ts";
import { callbacks, receiveCallback } from "../../runtime/remote/relay/worker-callback.ts";

export { callbacks };
export function remoteProfiles(env: Record<string, string | undefined>, allowed: boolean) {
	const worker = loadProfile(env.WARREN_REMOTE_WORKER_PROFILE, allowed);
	const assignment = assignmentProfile(env.WARREN_CODEX_ASSIGNMENT, allowed && !worker);
	return { worker, assignment };
}
export async function bootRemote(
	config: ReturnType<typeof remoteProfiles>,
	repos: Repos,
	broker: RunEventBroker,
	logger: { warn: (obj: object, msg: string) => void },
	stream: LifecycleStreamBroker,
) {
	const assignment = config.assignment && new Assignment(config.assignment, repos, broker, stream);
	const pending = await repos.runs.pendingWorker();
	if (pending?.agentName === "warren-codex" && !assignment?.matches(pending)) {
		const phase = "Unconfirmed, restore matching Codex assignment";
		const updated = await repos.runs.remoteChange(pending, {
			renderedAgentJson: { ...(pending.renderedAgentJson as object), phase },
		});
		if (!updated) throw new Error("Assignment changed during restore");
		const history = new WorkerHistory(pending.id, repos, broker, stream);
		history.notify(updated);
		await history.record("worker.phase", { phase });
		return;
	}
	if (assignment && pending && !assignment.matches(pending)) {
		await startRemote(undefined, repos, broker, logger, stream);
		return;
	}
	if (assignment) {
		const { stop } = watchAssignment(assignment);
		return { services: { assignment }, stop };
	}
	return startRemote(config.worker, repos, broker, logger, stream).then(
		(r) => r && { services: { remoteWorker: r.worker, rehearsal: r.rehearsal }, stop: r.stop },
	);
}

export async function startRemote(
	config: ControllerConfig | undefined,
	repos: Repos,
	broker: RunEventBroker,
	logger: { warn: (obj: object, msg: string) => void },
	stream: LifecycleStreamBroker,
	callbackSocket?: string,
	apiSocket?: string,
) {
	const outstanding = await repos.runs.pendingWorker();
	if (outstanding) {
		try {
			if (!config || ("mode" in config && config.mode === "relay")) throw new Error();
			new WorkerIdentity(config).check(outstanding);
		} catch {
			const history = new WorkerHistory(outstanding.id, repos, broker);
			await history.record("worker.phase", { phase: "restore matching worker profile" });
			await history.record("worker.resources", { usage: null, logsAvailable: false });
			logger.warn({}, "Remote reconciliation paused until the matching profile is restored");
		}
	}
	if (!config) return;
	if ("mode" in config && config.mode === "relay") {
		const status = rehearsalStatus(config);
		const listener = await listen(
			channel("callback", config.link, config.callbackKey, callbackSocket),
			async (input) => receiveDiagnostic(config, input),
		);
		return { rehearsal: status, stop: listener.stop };
	}
	const [api, gate] = transport(config, apiSocket);
	const worker = new RemoteWorker(config, repos, broker, api, stream, gate);
	const listener =
		"mode" in config
			? await listen(
					channel("callback", config.link, config.callbackKey, callbackSocket),
					(input) => receiveCallback(worker, input),
				)
			: Bun.serve({
					hostname: config.contract.callbackIp,
					port: callbackPort,
					tls: { cert: config.cert, key: config.key },
					maxRequestBodySize: 32768,
					idleTimeout: 25,
					development: false,
					fetch: callbacks(worker),
				});
	let pending = false;
	function poll() {
		if (pending) return;
		pending = true;
		void worker
			.tick()
			.catch(() => logger.warn({}, "Remote worker reconciliation failed"))
			.finally(() => {
				pending = false;
			});
	}
	poll();
	const timer = setInterval(poll, 2000);
	return {
		worker,
		async stop() {
			clearInterval(timer);
			await listener.stop(true);
			await worker.drain();
		},
	};
}

function transport(
	config: import("../../runtime/remote/profile.ts").ActiveConfig,
	apiSocket?: string,
) {
	if (!("mode" in config)) return [workerApi(config), undefined] as const;
	const gate = new RelayGate(config);
	return [isolatedApi(channel("api", config.link, config.apiKey, apiSocket), gate), gate] as const;
}
