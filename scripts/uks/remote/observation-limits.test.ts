import { expect, test } from "bun:test";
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
import { RelayGate } from "../../../src/runtime/remote/relay/evidence.ts";
import { ExternalApi, values } from "../../synthetic-worker/test/external.ts";
import { doctor, hostFixture } from "./host-fixture.ts";

function check(report: RelayReport, id: string) {
	const path = report.paths.find((p) => p.id === id);
	if (!path) throw Error("Missing relay check");
	return path;
}

test.each(["terminal", "removed", "retained"] as const)(
	"bounds authenticated callback success after worker is %s",
	async (stage) => {
		using f = hostFixture();
		await using db = await withDb();
		const repos = createRepos(db.db);
		const api = new ExternalApi();
		const worker = new RemoteWorker(f.config, repos, new RunEventBroker(), api);
		f.issue(f.good());
		await worker.dispatch(worker.id);
		await worker.callback(values(api.current?.spec?.containers[0]).WARREN_API_TOKEN ?? "", "inbox");
		const live = f.good().api;
		await worker.cancel(worker.id);
		if (stage !== "terminal") await worker.tick();
		const row = await repos.runs.require(worker.id);
		expect(row.state).toBe("cancelled");
		expect(row.reapedAt === null).toBe(stage === "terminal");
		const end = Date.parse(row.reapedAt ?? row.endedAt ?? "");
		expect(end).toBeGreaterThanOrEqual(live.at);
		f.issue({ ...f.good(), callback: live });
		expect(check(await worker.status(), "callback").state).toBe("healthy");
		// Advance past both millisecond boundaries even on fast local SQLite.
		await Bun.sleep(5);
		const now = Date.now();
		expect(now - 1).toBeGreaterThan(end);
		const callback =
			stage === "retained" ? { at: now, result: "failed", lastSuccess: now - 1 } : f.good(now).api;
		f.issue({ ...f.good(now), callback });
		const report = await worker.status();
		expect(report.dispatch.allowed).toBe(false);
		expect(check(report, "callback")).toMatchObject({
			state: "failed",
			reason: RELAY_REASONS.inconsistent,
			lastSuccess: null,
			checkedAt: null,
		});
		expect(safeRelayReport(report)).toEqual(report);
	},
);

function interrupted(f: ReturnType<typeof hostFixture>) {
	let now = Date.now() - 10000;
	const gate = new RelayGate(f.config, () => now);
	const before = f.good(now);
	now += 8000;
	f.issue({ ...before, api: f.good(now).api });
	gate.lost();
	now += 1000;
	const report = gate.report(false, false);
	expect(check(report, "api").reason).toBe(RELAY_REASONS.lost);
	expect(check(report, "host").state).toBe("stale");
	expect(safeRelayReport(report)).toEqual(report);
	return report;
}

test.each([-1, 0, 1])("checks host observation %d ms relative to proven API loss", (offset) => {
	using f = hostFixture();
	const report = interrupted(f);
	const host = check(report, "host");
	const at = (check(report, "api").checkedAt ?? 0) + offset;
	host.checkedAt = host.lastSuccess = at;
	host.freshUntil = at + RELAY_FRESHNESS_MS;
	host.state = "healthy";
	host.reason = RELAY_REASONS.healthy;
	if (offset > 0) expect(safeRelayReport(report)).toEqual(report);
	else expect(safeRelayReport(report)).toBeUndefined();
});

test("ordinary API failure without a proven cutoff preserves independent observations", () => {
	using f = hostFixture();
	let now = Date.now() - 10000;
	const gate = new RelayGate(f.config, () => now);
	const earlier = f.good(now);
	now += 5000;
	f.issue({ ...earlier, api: { at: now, result: "lost", lastSuccess: now - 1000 } });
	const report = gate.report(false, false);
	expect(check(report, "host").state).toBe("healthy");
	expect(safeRelayReport(report)).toEqual(report);
});

test("doctor rejects a failed observation still current across a confirmed loss", async () => {
	using f = hostFixture();
	const report = interrupted(f);
	const relay = check(report, "relay");
	relay.state = "failed";
	relay.reason = RELAY_REASONS.failed;
	relay.lastSuccess = null;
	relay.checkedAt = report.asOf - 2000;
	relay.freshUntil = relay.checkedAt + RELAY_FRESHNESS_MS;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: () => Response.json({ relay: report }),
	});
	try {
		const result = await doctor(f.root, server.url.origin, "test-only");
		expect(result.code).toBe(1);
		expect(result.out).toContain("permission unknown");
	} finally {
		server.stop(true);
	}
});

test.each(["checkedAt", "lastSuccess", "freshUntil", "asOf", "validUntil"])(
	"rejects malformed %s without numeric coercion",
	(field) => {
		using f = hostFixture();
		const report = interrupted(f);
		const target =
			field === "asOf" ? report : field === "validUntil" ? report.dispatch : check(report, "api");
		Object.assign(target, { [field]: { toString: null } });
		expect(safeRelayReport(report)).toBeUndefined();
	},
);
