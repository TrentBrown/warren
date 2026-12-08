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
import { ATTENTION_REASONS } from "../src/core/wire-coordinator.ts";
import {
	envelope,
	type JsonSchema,
	json,
	type PathItems,
	ref,
	withOperationDetails,
} from "./openapi-fragments.ts";

const STRING = { type: "string" } as const;
const NULLABLE_STRING = { type: ["string", "null"] } as const;
const NULLABLE_NUMBER = { type: ["number", "null"] } as const;
const nullableEnum = (values: readonly string[]): JsonSchema => ({
	type: ["string", "null"],
	enum: [...values, null],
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
	attention: {
		type: "array",
		items: { type: "string", enum: [...ATTENTION_REASONS] },
		description:
			"What needs attention, in this order: an open question names the worker, it failed, it succeeded with an open PR, or it is unfinished with no run event for the project's `attention.stallAfterMinutes` (default 20). Empty when nothing.",
	},
	steers: {
		type: "array",
		items: ref("SteerSummary"),
		description: "Every steer of the worker, oldest first (docs/design/steering-authority.md).",
	},
});

const COORDINATOR_RUNS: JsonSchema = envelope({
	coordinatorId: STRING,
	runs: { type: "array", items: ref("CoordinatorWorker") },
	total: { type: "integer" },
	needsAttention: {
		type: "integer",
		description: "How many of the listed `runs` have a non-empty `attention`.",
	},
	cursor: {
		type: "string",
		description:
			"Pass back as `changedSince`; starts with `c1.`. A later read lists workers whose state, failure reason, PR, end time, attention or open questions changed, or that recorded a new Warren lifecycle event.",
	},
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

const query = (name: string, schema: JsonSchema, description: string) => ({
	name,
	in: "query",
	required: false,
	schema,
	description,
});

/** Per-operation detail: success status, query parameters, request body, response body. */
const OPERATIONS: Record<string, Record<string, unknown>> = {
	"post /coordinators": {
		status: "201",
		requestBody: {
			required: false,
			content: json({
				type: "object",
				properties: { label: { type: "string", minLength: 1, maxLength: 200 } },
				additionalProperties: false,
			}),
		},
		body: envelope({ coordinator: ref("Coordinator") }),
	},
	"get /coordinators": {
		parameters: [
			query("limit", { type: "integer", minimum: 1, maximum: 500 }, "Default 50; newest first."),
		],
		body: envelope({ coordinators: { type: "array", items: ref("Coordinator") } }),
	},
	"get /coordinators/{id}": { body: envelope({ coordinator: ref("Coordinator") }) },
	"get /coordinators/{id}/runs": {
		parameters: [
			query(
				"changedSince",
				STRING,
				"A `cursor` from an earlier read: list only new and changed workers.",
			),
		],
		body: ref("CoordinatorRuns"),
	},
	"post /runs": {
		// The dispatch handler answers 201 (src/server/handlers/runs/dispatch.ts).
		status: "201",
		requestBody: {
			required: true,
			content: json({
				type: "object",
				description:
					"Dispatch fields (agent, project, prompt, ...; see docs/http-api.md). Only `coordinatorId` is modeled here.",
				properties: {
					coordinatorId: {
						type: "string",
						pattern: "^crd_[0-9a-z]{12}$",
						description:
							"Tag the run as this coordinator's worker; 400 malformed, 404 unknown, 409 at 500 workers.",
					},
					workflowId: {
						type: "string",
						minLength: 1,
						maxLength: 200,
						description:
							"Opaque controller workflow tag its steers record (docs/design/steering-authority.md); 400 on null or blank.",
					},
				},
				additionalProperties: true,
			}),
		},
	},
};

/** The generated paths with the coordinator operations' status, inputs and bodies filled in. */
export function withCoordinatorOperations<T extends PathItems>(paths: T): T {
	return withOperationDetails(paths, OPERATIONS);
}
