import { isDeepStrictEqual } from "node:util";
import { isScalar, parseDocument } from "yaml";
import { check } from "./check.ts";

export const fixture = {
	cluster_id: "00000000-0000-4000-8000-000000000010",
	groups: { workers: { min: 2, max: 10 } },
};

export function readPlan(input: string, max: 3 | 10 | 20 = 10): typeof fixture {
	// Require JSON syntax, then check the original mapping nodes. JSON.parse
	// alone silently keeps just the last occurrence of a duplicate key.
	const plan: unknown = JSON.parse(input);
	const doc = parseDocument(input, { schema: "json", uniqueKeys: true, logLevel: "error" });
	check(!doc.errors.length, "duplicate or ambiguous mock plan members");
	const expected = { cluster_id: fixture.cluster_id, groups: { workers: { min: 2, max } } };
	check(isDeepStrictEqual(plan, expected), "expected the UKS mock plan");
	// JSON.parse can round a fractional bound into an allowed integer.
	for (const key of ["min", "max"] as const) {
		const token = doc.getIn(["groups", "workers", key], true);
		check(
			isScalar(token) && token.source === String(expected.groups.workers[key]),
			"expected canonical integer worker counts",
		);
	}
	return expected;
}
