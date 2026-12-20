import { expect, test } from "bun:test";
import {
	instanceRelay,
	RELAY_FRESHNESS_MS,
	RELAY_REASONS,
	type RelayReport,
	safeRelayReport,
} from "../../../src/core/wire.ts";
import { basicReport, rehearsalStatus } from "../../../src/runtime/remote/relay/evidence.ts";
import { doctor, hostFixture } from "./host-fixture.ts";

function row(report: RelayReport, id: string) {
	const result = report.paths.find((p) => p.id === id);
	if (!result) throw new Error("Missing path");
	return result;
}

async function read(root: string, relay: RelayReport, runtime: string | undefined = "local") {
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: () =>
			Response.json({ runtime, authMode: "token", relay, remoteFixture: "run_0123456789ab" }),
	});
	try {
		return await doctor(root, server.url.origin, "fixture");
	} finally {
		await server.stop(true);
	}
}

test("only a local runtime can display a direct permission or produce a successful doctor", async () => {
	using f = hostFixture();
	const now = Date.now();
	const relay = basicReport("direct", false, true, now);
	expect(
		instanceRelay(
			{ relay, authMode: "token", remoteFixture: "run_0123456789ab", runtime: "local" },
			now,
		),
	).toEqual(relay);
	expect((await read(f.root, relay)).code).toBe(0);
	for (const runtime of ["docker", "k8s", "", undefined, null]) {
		expect(
			instanceRelay({ relay, authMode: "token", remoteFixture: "run_0123456789ab", runtime }, now),
		).toBeUndefined();
	}
	for (const runtime of ["docker", "k8s"]) {
		const result = await read(f.root, relay, runtime);
		expect(result.code).toBe(1);
		expect(result.out).toContain("permission unknown");
	}
});

test.each(["api", "relay"] as const)(
	"confirmed %s loss retires older or concurrent path checks, preserving separate account evidence",
	(id) => {
		using f = hostFixture();
		let now = Date.now() - 500;
		const status = rehearsalStatus({ ...f.config, cloud: true }, () => now);
		const start = now;
		now += 400;
		const checks = {
			...f.good(start),
			cloud: { at: start, result: "healthy" },
			host: { at: now - 100, result: "healthy" },
			cluster: { at: now, result: "healthy" },
			[id]: { at: now - 100, result: "lost", lastSuccess: start },
		};
		f.issue(checks);
		const report = status();
		expect(row(report, id).state).toBe("failed");
		expect(row(report, id).lastSuccess).toBe(start);
		for (const path of ["fixture", "overlay", "host", id === "api" ? "relay" : "api"]) {
			expect(row(report, path).state).toBe("stale");
		}
		for (const path of ["cloud", "cluster"]) expect(row(report, path).state).toBe("healthy");
		expect(safeRelayReport(report, now)).toEqual(report);
	},
);

test.each(["api", "fixture"] as const)(
	"reader and doctor reject a newer or simultaneous %s interruption with earlier current results",
	async (id) => {
		using f = hostFixture();
		let now = Date.now() - 20000;
		const status = rehearsalStatus(f.config, () => now);
		const before = now;
		now += 19000;
		f.issue(f.good(now - 9000));
		for (const delta of [0, 9000]) {
			const report = status();
			const checkedAt = now - 9000 + delta;
			Object.assign(row(report, id), {
				checkedAt,
				lastSuccess: before,
				freshUntil: checkedAt + RELAY_FRESHNESS_MS,
				state: id === "api" ? "failed" : "stale",
				reason: id === "api" ? RELAY_REASONS.lost : RELAY_REASONS.stale,
			});
			expect(safeRelayReport(report, now)).toBeUndefined();
			const result = await read(f.root, report);
			expect(result.code).toBe(1);
			expect(result.out).toContain("permission unknown");
		}
	},
);

test("doctor preserves ordinary failures with a previous success and rejects an impossible failed observation", async () => {
	using f = hostFixture();
	let now = Date.now() - 20000;
	const status = rehearsalStatus(f.config, () => now);
	const start = now;
	now += 19000;
	f.issue({ ...f.good(start), api: { at: now, result: "failed", lastSuccess: start } });
	const report = status();
	expect(row(report, "fixture").state).toBe("healthy");
	expect(safeRelayReport(report, now)).toEqual(report);
	const result = await read(f.root, report);
	expect(result.code).toBe(1);
	expect(result.out).not.toContain("permission unknown");
	expect(result.out).toContain(RELAY_REASONS.failed);
	row(report, "api").lastSuccess = now;
	expect(safeRelayReport(report, now)).toBeUndefined();
	expect((await read(f.root, report)).out).toContain("permission unknown");
});

test.each([-1, 0, 10000])(
	"disposable return marked stale %d ms from an independent current account failure",
	async (offset) => {
		using f = hostFixture();
		let now = Date.now() - 20000;
		const status = rehearsalStatus({ ...f.config, cloud: true }, () => now);
		const first = now;
		now += 20000;
		f.issue({
			...f.good(now - 5000),
			cloud: { at: first, result: "identity" },
			fixture: { at: first + offset, result: "failed" },
		});
		const report = status();
		expect(safeRelayReport(report, now)).toEqual(report);
		const fixture = row(report, "fixture");
		if (offset >= 0) {
			fixture.state = "stale";
			fixture.reason = RELAY_REASONS.stale;
			expect(safeRelayReport(report, now)).toBeUndefined();
		} else expect(fixture.state).toBe("stale");
		const result = await read(f.root, report);
		expect(result.code).toBe(1);
		expect(result.out.includes("permission unknown")).toBe(offset >= 0);
	},
);

test("doctor rejects a current failed check at or before a confirmed API loss", async () => {
	using f = hostFixture();
	let now = Date.now() - 20000;
	const status = rehearsalStatus(f.config, () => now);
	const first = now;
	now += 19000;
	f.issue({
		relay: { at: first, result: "failed" },
		api: { at: now, result: "lost", lastSuccess: first },
	});
	const report = status();
	expect(safeRelayReport(report, now)).toEqual(report);
	const session = row(report, "relay");
	expect(session.state).toBe("stale");
	session.state = "failed";
	session.reason = RELAY_REASONS.failed;
	for (const at of [first, now]) {
		session.checkedAt = at;
		session.freshUntil = at + RELAY_FRESHNESS_MS;
		expect(safeRelayReport(report, now)).toBeUndefined();
		const result = await read(f.root, report);
		expect(result.code).toBe(1);
		expect(result.out).toContain("permission unknown");
	}
});
