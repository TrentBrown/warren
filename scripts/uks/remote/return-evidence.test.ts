import { describe, expect, test } from "bun:test";
import {
	RELAY_FRESHNESS_MS,
	RELAY_REASONS,
	type RelayReport,
	safeRelayReport,
} from "../../../src/core/wire.ts";
import { createRepos } from "../../../src/db/repos/index.ts";
import { withDb } from "../../../src/db/testing.ts";
import { RunEventBroker } from "../../../src/runs/events.ts";
import { RemoteWorker } from "../../../src/runtime/remote/controller.ts";
import { relayConfig } from "../../../src/runtime/remote/profile.ts";
import { RelayGate } from "../../../src/runtime/remote/relay/evidence.ts";
import { ExternalApi, values } from "../../synthetic-worker/test/external.ts";
import { doctor, hostFixture } from "./host-fixture.ts";

function path(report: RelayReport, id: string) {
	const row = report.paths.find((p) => p.id === id);
	if (!row) throw Error("Missing check");
	return row;
}

async function refused(root: string, report: RelayReport) {
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: () => Response.json({ relay: report }),
	});
	try {
		const result = await doctor(root, server.url.origin, "test-only");
		expect(result.code).toBe(1);
		expect(result.out).toContain("permission unknown");
	} finally {
		server.stop(true);
	}
}

describe("relay observation order", () => {
	function conflict(f: ReturnType<typeof hostFixture>, offset: number) {
		const link = { ...f.link, cloud: true };
		const first = Date.now() - 20000;
		let now = first;
		const gate = new RelayGate(relayConfig({ ...f.profile, link }, f.profilePath), () => now);
		now += 20000;
		f.issue(
			{
				...f.good(now - 5000),
				cloud: { at: first, result: "identity" },
				fixture: { at: first + offset, result: "failed" },
			},
			link,
		);
		const report = gate.report(false, false);
		expect(safeRelayReport(report)).toEqual(report);
		expect(report.dispatch.allowed).toBe(offset < 0);
		if (offset < 0) return report;
		const row = path(report, "fixture");
		row.state = "stale";
		row.reason = RELAY_REASONS.stale;
		f.issue(f.good(now - 5000), link);
		report.dispatch = gate.report(false, false).dispatch;
		expect(report.dispatch.allowed).toBe(true);
		return report;
	}
	test.each([0, 10000])("rejects stale checks %d ms after a current failure", (offset) => {
		using f = hostFixture();
		expect(safeRelayReport(conflict(f, offset))).toBeUndefined();
	});
	test("preserves older stale returns and allows unrelated account failure", () => {
		using f = hostFixture();
		expect(safeRelayReport(conflict(f, -1))?.dispatch.allowed).toBe(true);
	});
	test("doctor rejects a stale return newer than an account failure", async () => {
		using f = hostFixture();
		await refused(f.root, conflict(f, 10000));
	});
});

describe("worker callback evidence", () => {
	test("refuses dispatch before insertion even after an allowed read", async () => {
		using f = hostFixture();
		await using db = await withDb();
		const repos = createRepos(db.db);
		const api = new ExternalApi();
		const worker = new RemoteWorker(f.config, repos, new RunEventBroker(), api);
		const pass = f.good();
		f.issue({ ...pass, fixture: pass.api });
		expect(await worker.availableId()).toBe(worker.id);
		f.issue({ ...pass, callback: pass.api });
		await expect(worker.dispatch(worker.id)).rejects.toThrow("locked");
		expect(await repos.runs.get(worker.id)).toBeNull();
		expect(api.created).toBe(0);
		expect(await worker.availableId()).toBeUndefined();
		const report = await worker.status();
		expect(report.dispatch.allowed).toBe(false);
		expect(path(report, "callback")).toMatchObject({
			state: "failed",
			reason: RELAY_REASONS.inconsistent,
		});
		expect(safeRelayReport(report)).toEqual(report);
	});
	test("withholds creation when impossible success appears after insertion", async () => {
		using f = hostFixture();
		await using db = await withDb();
		const repos = createRepos(db.db);
		const api = new ExternalApi();
		const worker = new RemoteWorker(f.config, repos, new RunEventBroker(), api);
		f.issue(f.good());
		const insert = repos.runs.create.bind(repos.runs);
		repos.runs.create = async (input) => {
			const row = await insert(input);
			f.issue({ ...f.good(), callback: f.good().api });
			return row;
		};
		expect((await worker.dispatch(worker.id)).state).toBe("queued");
		expect(api.created).toBe(0);
		expect(path(await worker.status(), "callback").state).toBe("failed");
	});
	test("preserves authenticated returns for a matching pinned worker", async () => {
		using f = hostFixture();
		await using db = await withDb();
		const api = new ExternalApi();
		const worker = new RemoteWorker(f.config, createRepos(db.db), new RunEventBroker(), api);
		f.issue(f.good());
		const row = await worker.dispatch(worker.id);
		const token = values(api.current?.spec?.containers[0]).WARREN_API_TOKEN ?? "";
		await worker.callback(token, "inbox");
		f.issue({ ...f.good(), callback: f.good().api });
		const report = await worker.status();
		expect(report.dispatch.allowed).toBe(false);
		expect(path(report, "callback").state).toBe("healthy");
		expect(safeRelayReport(report)).toEqual(report);
		if (row.createdAt === null) throw new Error("Missing run creation time");
		f.issue({ ...f.good(), callback: f.good(row.createdAt - 1).api });
		expect(path(await worker.status(), "callback").state).toBe("failed");
	});
});

describe("unused relay grant", () => {
	test.each(["healthy", "stale", "history"] as const)(
		"rejects %s callback success before any worker",
		(kind) => {
			using f = hostFixture();
			const now = Date.now();
			const gate = new RelayGate(f.config, () => now);
			const pass = f.good(now);
			f.issue(pass);
			const open = gate.report(false, false);
			const at = kind === "healthy" ? now : now - 1;
			const observation =
				kind === "history" ? { at, result: "failed", lastSuccess: at - 1 } : f.good(at).api;
			f.issue({ ...pass, callback: observation });
			expect(gate.report(false, false).dispatch.allowed).toBe(false);
			expect(() => gate.deadline()).toThrow("locked");
			expect(path(gate.report(true, false), "callback").lastSuccess).toBeNull();
			const row = path(open, "callback");
			const state = kind === "healthy" ? "healthy" : "stale";
			Object.assign(row, {
				state,
				reason: RELAY_REASONS[state],
				checkedAt: at,
				lastSuccess: kind === "history" ? at - 1 : at,
				freshUntil: at + RELAY_FRESHNESS_MS,
			});
			expect(safeRelayReport(open)).toBeUndefined();
		},
	);
	test("doctor refuses a successful worker callback on an unused grant", async () => {
		using f = hostFixture();
		const now = Date.now();
		const gate = new RelayGate(f.config, () => now);
		const pass = f.good(now);
		f.issue({ ...pass, fixture: pass.api });
		const report = gate.report(false, false);
		expect(report.dispatch.allowed).toBe(true);
		const row = path(report, "callback");
		Object.assign(row, {
			state: "healthy",
			reason: RELAY_REASONS.healthy,
			checkedAt: now,
			lastSuccess: now,
			freshUntil: now + RELAY_FRESHNESS_MS,
		});
		await refused(f.root, report);
	});
});
