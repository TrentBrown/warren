import type { Repos } from "../../db/repos/index.ts";
import type { RunEventBroker } from "../../runs/events.ts";
import type { LifecycleStreamBroker } from "../../runs/lifecycle-stream.ts";
import { workerApi } from "../../runtime/remote/client.ts";
import { RemoteWorker } from "../../runtime/remote/controller.ts";
import { WorkerHistory } from "../../runtime/remote/history.ts";
import { WorkerIdentity } from "../../runtime/remote/identity.ts";
import { callbackPort } from "../../runtime/remote/pod.ts";
import type { ControllerConfig } from "../../runtime/remote/profile.ts";
import { receiveDiagnostic } from "../../runtime/remote/relay/callback.ts";
import { channel, listen } from "../../runtime/remote/relay/channel.ts";
import { rehearsalStatus } from "../../runtime/remote/relay/evidence.ts";

// This listener has no route table, operator auth, CORS, cookies or UI fallback.
export function callbacks(worker: RemoteWorker) {
	return async (request: Request) => {
		const denied = () => Response.json({ error: "Worker callback refused" }, { status: 403 });
		try {
			const url = new URL(request.url);
			const prefix = `/runs/${worker.id}/`;
			const auth = request.headers.get("authorization");
			if (!auth?.startsWith("Bearer ") || !url.pathname.startsWith(prefix)) return denied();
			const token = auth.slice(7);
			const route = url.pathname.slice(prefix.length);
			if (request.method === "GET" && route === "inbox" && !url.search)
				return Response.json(await worker.callback(token, route));
			if (
				request.method === "GET" &&
				route === "finalize-intent" &&
				/^\?agent_exit=\d{1,3}$/.test(url.search)
			) {
				const exit = Number(url.searchParams.get("agent_exit"));
				return Response.json(await worker.callback(token, route, exit));
			}
			if (
				request.method === "POST" &&
				route === "finalize-result" &&
				!url.search &&
				request.headers.get("content-type") === "application/json"
			) {
				return Response.json(await worker.callback(token, route, undefined, await request.json()));
			}
			return denied();
		} catch {
			return denied();
		}
	};
}

export async function startRemote(
	config: ControllerConfig | undefined,
	repos: Repos,
	broker: RunEventBroker,
	logger: { warn: (obj: object, msg: string) => void },
	stream: LifecycleStreamBroker,
	callbackSocket?: string,
) {
	const outstanding = await repos.runs.pendingWorker();
	if (outstanding) {
		try {
			if (!config || "mode" in config) throw new Error();
			new WorkerIdentity(config).check(outstanding);
		} catch {
			const history = new WorkerHistory(outstanding.id, repos, broker);
			await history.record("worker.phase", { phase: "restore matching worker profile" });
			await history.record("worker.resources", { usage: null, logsAvailable: false });
			logger.warn({}, "Remote reconciliation paused until the matching profile is restored");
		}
	}
	if (!config) return;
	if ("mode" in config) {
		const status = rehearsalStatus(config);
		const listener = await listen(
			channel("callback", config.link, config.callbackKey, callbackSocket),
			async (input) => receiveDiagnostic(config, input),
		);
		return { rehearsal: status, stop: listener.stop };
	}
	const worker = new RemoteWorker(config, repos, broker, workerApi(config), stream);
	const listener = Bun.serve({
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
