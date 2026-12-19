import { expect, test } from "bun:test";
import { createRepos } from "../../src/db/repos/index.ts";
import type { EventRow } from "../../src/db/schema.ts";
import { withDb } from "../../src/db/testing.ts";
import { RunEventBroker, tailRunEvents } from "../../src/runs/events.ts";
import { RemoteWorker } from "../../src/runtime/remote/controller.ts";
import { runEventStreamLoop } from "../../src/ui/src/hooks/use-event-stream.helpers.ts";
import { ExternalApi, testConfig } from "./test/external.ts";

for (const delivery of ["replay", "live"]) {
	test(`detail reconnect keeps the first worker phase after relock via ${delivery}`, async () => {
		await using db = await withDb();
		const repos = createRepos(db.db);
		const api = new ExternalApi();
		const create = api.create.bind(api);
		api.create = async (pod) => {
			const created = await create(pod);
			created.status = { phase: "Pending" };
			return created;
		};
		const config = testConfig();
		const runId = config.contract.runId;
		const original = new RemoteWorker(config, repos, new RunEventBroker(), api);
		await original.dispatch(runId);

		const broker = new RunEventBroker();
		const restarted = new RemoteWorker({ ...config, admit: undefined }, repos, broker, api);
		const received: EventRow[] = [];
		let connected = false;
		await runEventStreamLoop<EventRow>({
			follow: true,
			isCancelled: () => false,
			isAuthError: () => false,
			seqOf: (row) => row.sandboxEventSeq,
			openStream: (sinceSeq) =>
				tailRunEvents({ runId, repos, broker, follow: connected, sinceSeq }),
			hasRunEnded: async () => connected,
			onEvent: (row) => {
				received.push(row);
				if (row.kind === "worker.resources") broker.close(runId);
			},
			onStatus: () => {},
			sleep: async () => {
				// The first response ends after Pending. Resume with a new worker and broker.
				if (connected || !api.current) throw new Error("unexpected reconnect");
				connected = true;
				api.current.status = { phase: "Running" };
				if (delivery === "replay") return restarted.tick();
				// Publish after the snapshot read while the live subscription is attached.
				const read = repos.events.listByRun.bind(repos.events);
				repos.events.listByRun = async (id, opts) => {
					repos.events.listByRun = read;
					const snapshot = await read(id, opts);
					await restarted.tick();
					return snapshot;
				};
			},
		});
		expect(received.map((row) => row.sandboxEventSeq)).toEqual([1, 2, 3]);
		expect(received[1]).toMatchObject({ kind: "worker.phase", payloadJson: { phase: "Running" } });
		expect(broker.subscriberCount(runId)).toBe(0);
	});
}
