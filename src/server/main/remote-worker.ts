import type { Repos } from "../../db/repos/index.ts";
import type { RunEventBroker } from "../../runs/events.ts";
import type { LifecycleStreamBroker } from "../../runs/lifecycle-stream.ts";
import { workerApi } from "../../runtime/remote/client.ts";
import { RemoteWorker } from "../../runtime/remote/controller.ts";
import { WorkerHistory } from "../../runtime/remote/history.ts";
import { WorkerIdentity } from "../../runtime/remote/identity.ts";
import { callbackPort } from "../../runtime/remote/pod.ts";
import type { ControllerConfig } from "../../runtime/remote/profile.ts";

import { isolatedApi } from "../../runtime/remote/relay/api.ts";
import { callbacks, receiveCallback } from "../../runtime/remote/relay/callback.ts";
import { channel, listen } from "../../runtime/remote/relay/channel.ts";
import { RelayGate } from "../../runtime/remote/relay/evidence.ts";

export { callbacks };
export async function startRemote(
	config: ControllerConfig | undefined,
	repos: Repos,
	broker: RunEventBroker,
	logger: { warn: (obj: object, msg: string) => void },
	stream: LifecycleStreamBroker,
) {
	const outstanding = await repos.runs.pendingWorker();
	if (outstanding) {
		try {
			if (!config) throw new Error();
			new WorkerIdentity(config).check(outstanding);
		} catch {
			const history = new WorkerHistory(outstanding.id, repos, broker);
			await history.record("worker.phase", { phase: "restore matching worker profile" });
			await history.record("worker.resources", { usage: null, logsAvailable: false });
			logger.warn({}, "Remote reconciliation paused until the matching profile is restored");
		}
	}
	if (!config) return;
	let gate: RelayGate | undefined;
	function viaRelay(link: Extract<ControllerConfig, { mode: "relay" }>) {
		const policy = new RelayGate(link);
		gate = policy;
		return isolatedApi(
			channel("api", link.link, link.apiKey),
			() => policy.deadline(),
			() => policy.lost(),
		);
	}
	const api = "mode" in config ? viaRelay(config) : workerApi(config);
	const worker = new RemoteWorker(config, repos, broker, api, stream, gate);
	const listener =
		"mode" in config
			? await listen(channel("callback", config.link, config.callbackKey), (input) =>
					receiveCallback(worker, input),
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
