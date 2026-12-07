/**
 * OpenAPI fragments for coordinator identity (docs/design/coordinators.md),
 * split out of `./generate-openapi.ts` (file-size budget). Enums derive from
 * `src/core/wire.ts`, like every other schema the generator emits.
 *
 * - `withCoordinatorSchemas` adds the operator-only `coordinatorId` to the
 *   `Run` document and the `Coordinator`, `CoordinatorWorker` and
 *   `CoordinatorRuns` documents.
 * - `COORDINATOR_RESPONSE_BODIES` are the four routes' 200/201 envelopes.
 */

import { PULL_REQUEST_LIFECYCLES, RUN_FAILURE_REASONS, RUN_STATES } from "../src/core/wire.ts";

type JsonSchema = Record<string, unknown>;

const STRING = { type: "string" } as const;
const NULLABLE_STRING = { type: ["string", "null"] } as const;
const NULLABLE_NUMBER = { type: ["number", "null"] } as const;
const ref = (name: string): JsonSchema => ({ $ref: `#/components/schemas/${name}` });
const nullableEnum = (values: readonly string[]): JsonSchema => ({
	type: ["string", "null"],
	enum: [...values, null],
});
const envelope = (properties: Record<string, JsonSchema>): JsonSchema => ({
	type: "object",
	properties,
	required: Object.keys(properties),
});

const COORDINATOR: JsonSchema = envelope({
	id: { type: "string", pattern: "^crd_[0-9a-z]{12}$" },
	label: NULLABLE_STRING,
	createdAt: STRING,
	createdBy: STRING,
});

const COORDINATOR_WORKER: JsonSchema = envelope({
	id: STRING,
	agentName: STRING,
	projectId: NULLABLE_STRING,
	state: { type: "string", enum: [...RUN_STATES] },
	failureReason: nullableEnum(RUN_FAILURE_REASONS),
	prUrl: NULLABLE_STRING,
	prState: nullableEnum(PULL_REQUEST_LIFECYCLES),
	branch: NULLABLE_STRING,
	costUsd: NULLABLE_NUMBER,
	createdAt: NULLABLE_NUMBER,
	startedAt: NULLABLE_STRING,
	endedAt: NULLABLE_STRING,
});

const COORDINATOR_RUNS: JsonSchema = envelope({
	coordinatorId: STRING,
	runs: { type: "array", items: ref("CoordinatorWorker") },
	total: { type: "integer" },
	cursor: { type: "string", description: "Pass back as `changedSince`; starts with `c1.`." },
});

/** The component schemas plus the coordinator documents and `Run.coordinatorId`. */
export function withCoordinatorSchemas(
	schemas: Record<string, JsonSchema>,
): Record<string, JsonSchema> {
	const run = schemas.Run ?? {};
	const properties = (run.properties ?? {}) as Record<string, JsonSchema>;
	return {
		...schemas,
		Run: {
			...run,
			properties: {
				...properties,
				coordinatorId: {
					...NULLABLE_STRING,
					description: "Parent coordinator (operator view only; `POST /runs` `coordinatorId`).",
				},
			},
		},
		Coordinator: COORDINATOR,
		CoordinatorWorker: COORDINATOR_WORKER,
		CoordinatorRuns: COORDINATOR_RUNS,
	};
}

/** The four coordinator routes' response envelopes, keyed `METHOD pattern`. */
export const COORDINATOR_RESPONSE_BODIES: Record<string, JsonSchema> = {
	"POST /coordinators": envelope({ coordinator: ref("Coordinator") }),
	"GET /coordinators": envelope({ coordinators: { type: "array", items: ref("Coordinator") } }),
	"GET /coordinators/:id": envelope({ coordinator: ref("Coordinator") }),
	"GET /coordinators/:id/runs": ref("CoordinatorRuns"),
};
