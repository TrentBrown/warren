import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load } from "js-yaml";
import { withSteerSchemas } from "./openapi-steers.ts";

type Doc = {
	paths: Record<string, Record<string, Record<string, unknown>>>;
	components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
};

describe("OpenAPI steer fragments (docs/design/steering-authority.md)", () => {
	test("adds Run.workflowId and the steer documents, keeping the rest", () => {
		const out = withSteerSchemas({ Run: { type: "object", properties: { id: {} } }, X: {} });
		expect(Object.keys(out).sort()).toEqual(
			["Run", "Steer", "SteerSender", "SteerSummary", "X"].sort(),
		);
		expect(Object.keys((out.Run?.properties ?? {}) as object)).toEqual(["id", "workflowId"]);
	});

	test("the published spec documents the steer request, both bodies and the worker steers", () => {
		const doc = load(
			readFileSync(resolve(import.meta.dir, "..", "docs/openapi.yaml"), "utf8"),
		) as Doc;
		const post = doc.paths["/runs/{id}/steer"]?.post;
		const body = JSON.stringify(post?.requestBody);
		for (const field of ["kind", "coordinatorId", "questionId", "workflowId", "fromActor"]) {
			expect(body).toContain(field);
		}
		expect(JSON.stringify(post?.responses)).toContain("#/components/schemas/Steer");
		const list = doc.paths["/runs/{id}/steers"]?.get;
		expect(list?.operationId).toBe("runSteersHandler");
		expect(JSON.stringify(list?.responses)).toContain("#/components/schemas/Steer");
		expect(doc.components.schemas.CoordinatorWorker?.properties?.steers).toBeDefined();
		expect(doc.components.schemas.Run?.properties?.workflowId).toBeDefined();
	});
});
