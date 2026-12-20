import { expect, test } from "bun:test";
import {
	instanceRelay,
	RELAY_FRESHNESS_MS,
	RELAY_REASONS,
	type RelayReport,
	safeRelayReport,
} from "../../../src/core/wire.ts";
import { rehearsalStatus } from "../../../src/runtime/remote/relay/evidence.ts";
import { doctor, hostFixture } from "./host-fixture.ts";

function check(report: RelayReport | undefined, id: string) {
	const row = report?.paths.find((p) => p.id === id);
	if (!row) throw new Error("Missing path");
	return row;
}
test.each(["healthy", "failed", "lost", "identity"])(
	"ordinary %s API observation expires before the next poll",
	(result) => {
		using f = hostFixture();
		let now = Date.now();
		const status = rehearsalStatus(f.config, () => now);
		f.issue({ ...f.good(now), api: { at: now, result } });
		const original = status();
		const state = result === "healthy" ? "healthy" : "failed";
		for (const offset of [-1, 0, 1]) {
			now = original.asOf + RELAY_FRESHNESS_MS + offset;
			const expected = offset < 0 ? state : "stale";
			expect(check(status(), "api").state).toBe(expected);
			expect(check(safeRelayReport(original, now), "api").state).toBe(expected);
			expect(status().dispatch).toEqual(original.dispatch);
		}
		f.issue(f.good(now));
		expect(check(status(), "api").state).toBe("healthy");
		expect(check(original, "api").state).toBe(state);
	},
);
test("credential expiry caps cached API success and loss retires earlier checks", () => {
	using f = hostFixture();
	let now = Date.now();
	const start = now;
	const status = rehearsalStatus({ ...f.config, expiresAt: now + 50 }, () => now);
	f.issue(f.good(now));
	const original = status();
	expect(check(original, "api").freshUntil).toBe(now + 50);
	now += 10;
	f.issue({ ...f.good(start), relay: { at: now, result: "lost" } });
	expect(check(status(), "api").state).toBe("stale");
	expect(check(status(), "relay").state).toBe("failed");
	expect(safeRelayReport(status(), now)).toEqual(status());
	now += 40;
	expect(check(safeRelayReport(original, now), "api").state).toBe("stale");
	expect(check(status(), "api").reason).toBe(RELAY_REASONS.expired);
	expect(status().dispatch.allowed).toBe(false);
});
test("no stored or reported callback qualifies a worker, even after a healthy disposable return", async () => {
	using f = hostFixture();
	const now = Date.now();
	const status = rehearsalStatus(f.config, () => now);
	const good = f.good(now);
	f.issue(good);
	const report = status();
	expect(instanceRelay({ runtime: "local", authMode: "token", relay: report }, now)).toEqual(
		report,
	);
	for (const runtime of [null, undefined, "k8s", "docker"])
		expect(instanceRelay({ runtime, authMode: "token", relay: report }, now)).toBeUndefined();
	for (const patch of [
		{ callback: good.api },
		{ preflight: good.api },
		{ api: { at: now + 1, result: "healthy" } },
		{ api: { at: "bad", result: "healthy" } },
	]) {
		f.issue({ ...good, ...patch });
		expect(check(status(), "api").state).toBe("failed");
		expect(check(status(), "callback").state).toBe("unverified");
	}
	const worker = check(report, "callback");
	Object.assign(worker, {
		state: "healthy",
		checkedAt: now,
		lastSuccess: now,
		freshUntil: now + RELAY_FRESHNESS_MS,
		reason: RELAY_REASONS.healthy,
	});
	expect(safeRelayReport(report, now)).toBeUndefined();
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch: () => Response.json({ runtime: "local", authMode: "token", relay: report }),
	});
	try {
		const result = await doctor(f.root, server.url.origin, "fixture");
		expect(result.code).toBe(1);
		expect(result.out).toContain("permission unknown");
	} finally {
		await server.stop(true);
	}
});
test.each(["checkedAt", "lastSuccess", "freshUntil", "asOf", "validUntil"])(
	"rejects malformed %s without numeric coercion",
	(field) => {
		using f = hostFixture();
		const report = rehearsalStatus(f.config)();
		const target =
			field === "asOf" ? report : field === "validUntil" ? report.dispatch : check(report, "api");
		Object.assign(target, { [field]: { toString: null } });
		expect(safeRelayReport(report)).toBeUndefined();
	},
);
