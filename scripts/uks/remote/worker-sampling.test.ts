import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRepos } from "../../../src/db/repos/index.ts";
import { withDb } from "../../../src/db/testing.ts";
import { RunEventBroker } from "../../../src/runs/events.ts";
import { workerApi } from "../../../src/runtime/remote/client.ts";
import { RemoteWorker } from "../../../src/runtime/remote/controller.ts";
import { scope, workerConfig } from "../../../src/runtime/remote/profile.ts";
import { channel, listen } from "../../../src/runtime/remote/relay/channel.ts";
import { RelayGate } from "../../../src/runtime/remote/relay/gate.ts";
import { isolatedApi, workerOperations } from "../../../src/runtime/remote/relay/worker-api.ts";
import { ExternalApi, tlsFixture } from "../../synthetic-worker/test/external.ts";
import { hostFixture } from "./host-fixture.ts";

for (const operation of ["logs", "metrics", "remove", "create", "optional"] as const) {
	test(`relay operation outcome for ${operation} preserves the correct recovery boundary`, async () => {
		using f = hostFixture();
		await using db = await withDb();
		const repos = createRepos(db.db);
		const cfg = workerConfig(
			{
				mode: "relay-worker",
				link: { ...f.link, access: "worker" },
				apiKey: f.profile.apiKey,
				callbackKey: f.profile.callbackKey,
				signingKey: f.direct.signingKey,
			},
			f.profilePath,
		);
		const id = cfg.contract.runId;
		const tls = tlsFixture(f.root);
		const server = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			tls,
			fetch: () => new Response("private reason", { status: 429 }),
		});
		const remote = workerApi({
			...f.direct,
			apiIp: "127.0.0.1",
			apiPort: Number(server.url.port),
			apiCa: tls.cert,
		});
		const api = new ExternalApi();
		const c = channel("api", cfg.link, cfg.apiKey, join(f.root, "sample"));
		const listener = await listen(c, workerOperations(cfg.link, api));
		let now = Date.now();
		const gate = new RelayGate(cfg, () => now);
		const worker = new RemoteWorker(
			cfg,
			repos,
			new RunEventBroker(),
			isolatedApi(c, gate),
			undefined,
			gate,
		);
		const hash = scope(cfg.link);
		const refresh = () =>
			writeFileSync(f.record, JSON.stringify({ scope: hash, checks: f.good(now) }), {
				mode: 0o600,
			});
		try {
			refresh();
			writeFileSync(
				`${f.profilePath}.grant`,
				JSON.stringify({ scope: hash, runId: id, issuedAt: now, until: now + 30000 }),
				{ mode: 0o600 },
			);
			const pending = async () => expect((await repos.runs.require(id)).reapedAt).toBeNull();
			if (operation === "create") Object.assign(api, { create: remote.create });
			await worker.dispatch(id);
			now++;
			if (operation === "create") {
				await pending();
				expect(
					(await repos.events.listByRun(id)).some(
						(e) => (e.payloadJson as { phase?: string }).phase === "submission uncertain",
					),
				).toBe(true);
			} else {
				if (!api.current) throw new Error("Expected running worker");
				api.current.status = { phase: "Failed" };
				if (operation === "logs" || operation === "metrics") {
					await server.stop(true);
					const restore = api[operation];
					Object.assign(api, { [operation]: remote[operation] });
					await worker.tick();
					expect(gate.canRecover()).toBe(false);
					expect(gate.report(true, true).lastLossAt).toBe(now);
					expect(api.removed).toBe(0);
					await pending();
					await worker.tick();
					expect(api.removed).toBe(0);
					now++;
					refresh();
					Object.assign(api, { [operation]: restore });
				}
				if (operation === "remove") {
					const remove = api.remove;
					api.remove = remote.remove;
					await worker.tick();
					await pending();
					expect(gate.canRecover()).toBe(true);
					const events = await repos.events.listByRun(id);
					expect(
						events.some(
							(e) =>
								e.kind === "worker.cleanup" &&
								(e.payloadJson as { reason?: string }).reason === "delete request failed",
						),
					).toBe(true);
					expect(JSON.stringify(events)).not.toContain("private reason");
					api.remove = remove;
				}
				if (operation === "optional")
					Object.assign(api, { logs: remote.logs, metrics: remote.metrics });
				await worker.tick();
				expect(api.removed).toBe(1);
				await worker.tick();
				expect((await repos.runs.require(id)).reapedAt).toBeTruthy();
				expect(api.created).toBe(1);
			}
			const report = await worker.status();
			expect(report?.paths.find((p) => p.id === "api")?.state).toBe("healthy");
			expect(report?.dispatch.allowed).toBe(false);
		} finally {
			await listener.stop();
			await server.stop(true);
		}
	});
}
