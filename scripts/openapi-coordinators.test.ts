import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load } from "js-yaml";
import { withCoordinatorSchemas } from "./openapi-coordinators.ts";

type Doc = {
	paths: Record<
		string,
		Record<string, { operationId: string; responses: Record<string, unknown> }>
	>;
	components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
};

describe("OpenAPI coordinator fragments (docs/design/coordinators.md)", () => {
	test("adds Run.coordinatorId and the coordinator documents, keeping the rest", () => {
		const out = withCoordinatorSchemas({ Run: { type: "object", properties: { id: {} } }, X: {} });
		expect(Object.keys(out).sort()).toEqual(
			["Coordinator", "CoordinatorRuns", "CoordinatorWorker", "Run", "X"].sort(),
		);
		expect(Object.keys((out.Run?.properties ?? {}) as object)).toEqual(["id", "coordinatorId"]);
	});

	test("the published spec documents the 4 routes with unique operationIds and bodies", () => {
		const doc = load(
			readFileSync(resolve(import.meta.dir, "..", "docs/openapi.yaml"), "utf8"),
		) as Doc;
		const ops = [
			doc.paths["/coordinators"]?.post,
			doc.paths["/coordinators"]?.get,
			doc.paths["/coordinators/{id}"]?.get,
			doc.paths["/coordinators/{id}/runs"]?.get,
		];
		expect(ops.map((op) => op?.operationId)).toEqual([
			"coord.create",
			"coord.list",
			"coord.get",
			"coord.runs",
		]);
		for (const op of ops) expect(JSON.stringify(op?.responses)).toContain("$ref");
		expect(Object.keys(ops[0]?.responses ?? {})).toEqual(["201", "default"]);
		const params = (op: unknown) =>
			((op as { parameters?: { name: string; in: string }[] })?.parameters ?? []).map(
				(p) => `${p.in}:${p.name}`,
			);
		expect(params(ops[1])).toEqual(["query:limit"]);
		expect(params(ops[3])).toEqual(["path:id", "query:changedSince"]);
		expect(JSON.stringify((ops[0] as { requestBody?: unknown })?.requestBody)).toContain("label");
		const dispatch = doc.paths["/runs"]?.post as { requestBody?: unknown } | undefined;
		expect(JSON.stringify(dispatch?.requestBody)).toContain("coordinatorId");
		expect(Object.keys((dispatch as { responses?: object })?.responses ?? {})).toEqual([
			"201",
			"default",
		]);
		expect(doc.components.schemas.Run?.properties).toHaveProperty("coordinatorId");
		const ids = Object.values(doc.paths).flatMap((item) =>
			Object.values(item).map((op) => op.operationId),
		);
		expect(new Set(ids).size).toBe(ids.length);
	});
});
