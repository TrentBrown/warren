import { expect, test } from "bun:test";
import { RELAY_REASONS, safeRelayReport } from "../../../src/core/wire.ts";
import { basicReport, RelayGate } from "../../../src/runtime/remote/relay/evidence.ts";
import { hostFixture } from "./host-fixture.ts";

test.each(["direct", "disabled"] as const)(
	"%s reports require their own scopes, paths and permission reasons",
	(mode) => {
		const now = Date.now();
		for (const pending of [true, false]) {
			const basic = basicReport(mode, pending, false, now);
			expect(safeRelayReport(basic, now)).toEqual(basic);
			const other = basicReport(mode === "direct" ? "disabled" : "direct", false, false, now);
			expect(safeRelayReport({ ...basic, dispatch: other.dispatch }, now)).toBeUndefined();
			for (const path of basic.paths) {
				const state = path.state === "disabled" ? "unverified" : "disabled";
				for (const patch of [{ scope: "Relay profile" }, { state, reason: RELAY_REASONS[state] }]) {
					const paths = basic.paths.map((p) => (p === path ? { ...p, ...patch } : p));
					expect(safeRelayReport({ ...basic, paths }, now)).toBeUndefined();
				}
			}
		}
	},
);

test("a locked relay cannot import a direct decision or a different node", () => {
	using f = hostFixture();
	const now = Date.now();
	const report = new RelayGate(f.config, () => now).report(true, false);
	expect(safeRelayReport(report, now)).toEqual(report);
	const direct = basicReport("direct", false, false, now);
	expect(safeRelayReport({ ...report, dispatch: direct.dispatch }, now)).toBeUndefined();
	for (const scope of ["Direct profile", "Node 99"]) {
		const paths = report.paths.map((p) => (p.id === "callback" ? { ...p, scope } : p));
		expect(safeRelayReport({ ...report, paths }, now)).toBeUndefined();
	}
});
