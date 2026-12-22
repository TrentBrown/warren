import { expect, test } from "bun:test";
import { instanceRelay, RELAY_REASONS } from "../../../src/core/wire.ts";
import { healthSamples } from "../../ui-visual/worker-health-fixture.ts";
import { doctor, hostFixture } from "./host-fixture.ts";

function reports(now: number) {
	const relay = healthSamples(now).valid[2];
	if (!relay) throw Error("Missing qualified fixture");
	relay.dispatch = {
		allowed: true,
		reason: "One synthetic relay worker is authorized.",
		action: "Submit the approved fixture once.",
		validUntil: now + 10000,
	};
	const locked = structuredClone(relay);
	locked.dispatch = {
		allowed: false,
		reason: "Required relay evidence is unavailable.",
		action: "Recheck isolation and both relay paths.",
		validUntil: null,
	};
	const loss = structuredClone(locked);
	const api = loss.paths.find((p) => p.id === "api");
	if (!api) throw Error("Missing API");
	Object.assign(api, {
		state: "failed",
		reason: RELAY_REASONS.lost,
		checkedAt: now - 299000,
		lastSuccess: null,
		freshUntil: now + 1000,
	});
	return { relay, locked, loss };
}
const local = { runtime: "local", authMode: "token", remoteFixture: "run_0123456789ab" };
test("F55 accepts only the authorized local token envelope", () => {
	const now = Date.now(),
		{ relay } = reports(now);
	for (const runtime of [undefined, "k8s", null, {}, true])
		expect(instanceRelay({ ...local, runtime, relay }, now)).toBeUndefined();
	expect(instanceRelay({ ...local, relay }, now)?.dispatch.allowed).toBe(true);
	expect(instanceRelay({ ...local, relay }, now + 10000)).toBeUndefined();
});
test("F56 distinguishes a missing check from a contradictory reason", () => {
	const now = Date.now(),
		{ locked, loss } = reports(now);
	expect(instanceRelay({ ...local, relay: locked }, now)).toBeUndefined();
	expect(instanceRelay({ ...local, relay: loss }, now)?.dispatch.allowed).toBe(false);
});
test("F57 recorded API interruption becomes stale without polling", () => {
	const now = Date.now(),
		{ loss } = reports(now);
	for (const offset of [999, 1000, 1001]) {
		const api = instanceRelay({ ...local, relay: loss }, now + offset)?.paths.find(
			(p) => p.id === "api",
		);
		expect(api?.state).toBe(offset < 1000 ? "failed" : "stale");
	}
});
test("operator doctor and console readers agree on worker decisions", async () => {
	using f = hostFixture();
	const { relay, locked, loss } = reports(Date.now());
	let input: unknown;
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json(input) });
	try {
		for (const [facts, code, part] of [
			[{ ...local, relay }, 0, "Dispatch allowed"],
			[{ ...local, runtime: "docker", relay }, 1, "permission unknown"],
			[{ ...local, runtime: undefined, relay }, 1, "permission unknown"],
			[{ ...local, relay: locked }, 1, "permission unknown"],
			[{ ...local, relay: loss }, 1, "Dispatch locked"],
		] as const) {
			input = facts;
			const r = await doctor(f.root, server.url.origin, "test", "pretty");
			expect(r.code).toBe(code);
			expect(r.out + r.err).toContain(part);
		}
	} finally {
		await server.stop(true);
	}
});
