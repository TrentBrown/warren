import { expect, test } from "bun:test";
import { RELAY_REASONS, type RelayReport, safeRelayReport } from "../../../src/core/wire.ts";
import { relayConfig } from "../../../src/runtime/remote/profile.ts";
import { rehearsalStatus } from "../../../src/runtime/remote/relay/evidence.ts";
import { doctor, hostFixture } from "./host-fixture.ts";

function replace(report: RelayReport, from: RelayReport, id: string) {
	const selected = from.paths.find((p) => p.id === id);
	if (!selected) throw Error("Missing check");
	return { ...report, paths: report.paths.map((p) => (p.id === id ? selected : p)) };
}

function checkSwaps(first: RelayReport, second: RelayReport) {
	for (const [base, from] of [
		[first, second],
		[second, first],
	] as const) {
		for (const { id, state } of from.paths) {
			if (id === "callback" || (id === "cloud" && state === "unconfigured")) continue;
			expect(safeRelayReport(replace(base, from, id), base.asOf)).toBeUndefined();
		}
	}
}

for (const cloud of [true, false]) {
	test(`all participating paths describe a single evidence record with cloud enabled ${cloud}`, () => {
		using f = hostFixture();
		const link = { ...f.link, cloud };
		const now = Date.now();
		const status = rehearsalStatus(relayConfig({ ...f.profile, link }, f.profilePath), () => now);
		const missing = status();
		f.issue({}, { ...link, session: crypto.randomUUID() });
		const invalid = status();
		f.issue({}, link);
		const unchecked = status();
		const good = f.good(now);
		f.issue({ ...good, cloud: good.api }, link);
		const healthy = status();
		for (const original of [missing, invalid, unchecked, healthy]) {
			expect(safeRelayReport(original, now)).toEqual(original);
			expect(original.dispatch.allowed).toBe(false);
			expect(original.paths.find((p) => p.id === "callback")?.state).toBe("unverified");
			if (!cloud) expect(original.paths.find((p) => p.id === "cloud")?.state).toBe("unconfigured");
		}
		for (const bad of [invalid, missing]) {
			for (const valid of [healthy, unchecked]) checkSwaps(bad, valid);
		}
		checkSwaps(invalid, missing);
	});
}

for (const reason of ["inconsistent", "unconfigured"] as const) {
	test(`doctor rejects healthy checks alongside an ${reason} record`, async () => {
		using f = hostFixture();
		const now = Date.now();
		const status = rehearsalStatus(f.config, () => now);
		if (reason === "inconsistent") f.issue({ invalid: true });
		const invalid = status();
		expect(invalid.paths.find((p) => p.id === "host")?.reason).toBe(RELAY_REASONS[reason]);
		f.issue(f.good(now));
		const relay = replace(status(), invalid, "host");
		const server = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch: () => Response.json({ runtime: "local", authMode: "token", relay }),
		});
		try {
			const result = await doctor(f.root, server.url.origin, "fixture");
			expect(result.code).toBe(1);
			expect(result.out).toContain("permission unknown");
			expect(result.out).not.toContain("healthy");
		} finally {
			await server.stop(true);
		}
	});
}
