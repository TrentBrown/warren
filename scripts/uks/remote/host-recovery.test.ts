import { expect, test } from "bun:test";
import { join } from "node:path";
import { createRepos } from "../../../src/db/repos/index.ts";
import { withDb } from "../../../src/db/testing.ts";
import { RunEventBroker } from "../../../src/runs/events.ts";
import { LifecycleStreamBroker } from "../../../src/runs/lifecycle-stream.ts";
import { RemoteWorker } from "../../../src/runtime/remote/controller.ts";
import { WorkerIdentity } from "../../../src/runtime/remote/identity.ts";
import { startRemote } from "../../../src/server/main/remote-worker.ts";
import { ExternalApi } from "../../synthetic-worker/test/external.ts";
import { hostFixture } from "./host-fixture.ts";

test.each(["matching direct", "unknown legacy"])(
	"rehearsal leaves %s ownership intact during restart",
	async (mode) => {
		using f = hostFixture();
		await using db = await withDb();
		const repos = createRepos(db.db);
		const broker = new RunEventBroker();
		const api = new ExternalApi();
		const direct = new WorkerIdentity(f.direct);
		const { row } = await direct.reserve(repos.runs, direct.id);
		if (mode === "unknown legacy") {
			await repos.runs.remoteChange(row, {
				renderedAgentJson: { ...direct.newDescriptor(), profile: "0".repeat(64) },
			});
		}
		const held = await repos.runs.pendingWorker();
		expect(held?.id).toBe(direct.id);
		const messages: string[] = [];
		const logger = { warn: (_: object, message: string) => messages.push(message) };
		const stream = new LifecycleStreamBroker();
		const start = () =>
			startRemote(f.config, repos, broker, logger, stream, join(f.root, "callback"));
		const first = await start();
		if (!first?.rehearsal) throw Error("Expected rehearsal");
		try {
			expect(first.worker).toBeUndefined();
			f.issue(f.good());
			expect(first.rehearsal().dispatch.allowed).toBe(false);
			expect(first.rehearsal().paths.find((p) => p.id === "api")?.state).toBe("healthy");
		} finally {
			await first.stop();
		}
		await Bun.sleep(3);
		const restarted = await start();
		if (!restarted?.rehearsal) throw Error("Expected rehearsal");
		try {
			expect(restarted.rehearsal().paths.find((p) => p.id === "api")?.state).toBe("stale");
			expect(await repos.runs.pendingWorker()).toEqual(held);
			expect(messages).toHaveLength(2);
			const worker = new RemoteWorker(f.direct, repos, broker, api);
			if (mode === "matching direct") expect((await worker.dispatch(row.id)).id).toBe(row.id);
			else await expect(worker.dispatch(row.id)).rejects.toThrow("binding");
			expect(api.created + api.removed).toBe(0);
		} finally {
			await restarted.stop();
		}
	},
);

test("a relay profile cannot construct a direct worker even with injected grant fields", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const mixed = { ...f.direct, ...f.config, admit: true };
	expect(
		() => new RemoteWorker(mixed, createRepos(db.db), new RunEventBroker(), new ExternalApi()),
	).toThrow("direct worker");
});
