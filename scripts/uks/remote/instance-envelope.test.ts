import { expect, test } from "bun:test";
import {
	instanceRelay,
	RELAY_REASONS,
	type RelayReport,
	safeRelayReport,
} from "../../../src/core/wire.ts";
import { basicReport, rehearsalStatus } from "../../../src/runtime/remote/relay/evidence.ts";
import { doctor, hostFixture } from "./host-fixture.ts";

const local = { runtime: "local", authMode: "token" };
const valid = "run_0123456789ab";
async function diagnose(root: string, facts: unknown) {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json(facts) });
	try {
		return await doctor(root, server.url.origin, "fixture");
	} finally {
		await server.stop(true);
	}
}

test("both configured profiles require token mode for operator status", async () => {
	using f = hostFixture();
	const now = Date.now();
	const status = rehearsalStatus(f.config, () => now);
	f.issue(f.good(now));
	for (const relay of [basicReport("direct", false, true, now), status()]) {
		const facts = { ...local, relay, remoteFixture: relay.mode === "direct" ? valid : undefined };
		expect(instanceRelay(facts, now)).toEqual(relay);
		for (const authMode of ["public", "", null, undefined, {}, true])
			expect(instanceRelay({ ...facts, authMode }, now)).toBeUndefined();
		for (const authMode of ["public", undefined]) {
			const result = await diagnose(f.root, { ...facts, authMode });
			expect(result.code).toBe(1);
			expect(result.out).toContain("permission unknown");
		}
	}
});

test("both readers require a valid run ID paired with an affirmative direct decision", async () => {
	using f = hostFixture();
	const now = Date.now();
	const relay = basicReport("direct", false, true, now);
	const direct = { ...local, relay };
	for (const remoteFixture of [
		"prj_0123456789ab",
		null,
		undefined,
		{ id: valid },
		"run_123",
		"run_0123456789ai",
		`${valid}0`,
	]) {
		expect(instanceRelay({ ...direct, remoteFixture }, now)).toBeUndefined();
	}
	for (const remoteFixture of ["prj_0123456789ab", undefined]) {
		const result = await diagnose(f.root, { ...direct, remoteFixture });
		expect(result.code).toBe(1);
		expect(result.out).toContain("permission unknown");
	}
	expect((await diagnose(f.root, { ...direct, remoteFixture: valid })).code).toBe(0);
	const locked = basicReport("direct", true, false, now);
	for (const remoteFixture of [valid, undefined]) {
		expect(instanceRelay({ ...local, remoteFixture, relay: locked }, now)).toEqual(locked);
	}
});

function path(report: RelayReport, id: string) {
	const value = report.paths.find((p) => p.id === id);
	if (!value) throw Error("Missing check");
	return value;
}
test("expired credentials cannot explain a loss if the read succeeded or an intervening check is current", async () => {
	using f = hostFixture();
	let now = Date.now() - 20000;
	const first = now;
	const status = rehearsalStatus({ ...f.config, cloud: true, expiresAt: first + 19500 }, () => now);
	now += 20000;
	for (const result of ["healthy", "lost"]) {
		f.issue({
			...f.good(now - 3000),
			cloud: { at: first, result: "identity" },
			fixture: { at: now - 5000, result: "healthy" },
			api: { at: now - 1000, result },
		});
		const report = status();
		expect(path(report, "api").reason).toBe(RELAY_REASONS.expired);
		expect(safeRelayReport(report, now)).toEqual(report);
		const control = await diagnose(f.root, { ...local, relay: report });
		expect(control.out).not.toContain("permission unknown");
		if (result === "lost") {
			const host = path(report, "host");
			expect(host.state).toBe("stale");
			host.state = "healthy";
			host.reason = RELAY_REASONS.healthy;
		} else {
			for (const id of ["fixture", "relay", "host", "cluster", "overlay"]) {
				const row = path(report, id);
				row.state = "stale";
				row.reason = RELAY_REASONS.stale;
			}
		}
		expect(safeRelayReport(report, now)).toBeUndefined();
		const response = await diagnose(f.root, { ...local, relay: report });
		expect(response.code).toBe(1);
		expect(response.out).toContain("permission unknown");
	}
});
