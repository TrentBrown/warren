/**
 * OpenAPI fragments for steering authority (docs/design/steering-authority.md),
 * split out of `./generate-openapi.ts` (file-size budget). Enums derive from
 * `src/core/wire-steer.ts` and `src/core/wire.ts`, like every other schema the
 * generator emits.
 *
 * - `withSteerSchemas` adds the operator-only `Run.workflowId` and the
 *   `Steer`, `SteerSender` and `SteerSummary` documents.
 * - `withSteerOperations` fills in `POST /runs/:id/steer` (body and 200
 *   envelope) and `GET /runs/:id/steers`.
 */

import { INBOX_PRIORITIES } from "../src/core/wire.ts";
import {
	STEER_BODY_MAX_BYTES,
	STEER_DISPOSITIONS,
	STEER_KIND_SOURCES,
	STEER_KINDS,
	STEER_SENDER_KINDS,
	WORKFLOW_ID_MAX_CHARS,
} from "../src/core/wire-steer.ts";
import {
	envelope,
	type JsonSchema,
	json,
	ref,
	withOperationDetails,
} from "./openapi-coordinators.ts";

const STRING = { type: "string" } as const;
const NULLABLE_STRING = { type: ["string", "null"] } as const;
const oneOf = (values: readonly string[]): JsonSchema => ({ type: "string", enum: [...values] });

const STEER_SENDER: JsonSchema = {
	type: "object",
	description:
		"Who the authenticated principal says sent the steer. `verification` is `asserted`: under one operator token Warren proves only the principal; a coordinator sender is existence-checked.",
	properties: {
		kind: oneOf(STEER_SENDER_KINDS),
		coordinatorId: STRING,
		label: NULLABLE_STRING,
		name: NULLABLE_STRING,
		verification: { type: "string", enum: ["asserted"] },
	},
	required: ["kind", "verification"],
};

const STEER: JsonSchema = envelope({
	id: { type: "string", pattern: "^stc_[0-9a-z]{12}$" },
	runId: STRING,
	sentAt: STRING,
	principal: STRING,
	sender: ref("SteerSender"),
	kind: oneOf(STEER_KINDS),
	kindSource: oneOf(STEER_KIND_SOURCES),
	body: STRING,
	questionId: NULLABLE_STRING,
	workflowId: NULLABLE_STRING,
	runCoordinatorId: NULLABLE_STRING,
	runWorkflowId: NULLABLE_STRING,
	priority: oneOf(INBOX_PRIORITIES),
	disposition: oneOf(STEER_DISPOSITIONS),
	messageId: NULLABLE_STRING,
	grantQuestionId: NULLABLE_STRING,
});

const STEER_SUMMARY: JsonSchema = envelope({
	id: STRING,
	kind: oneOf(STEER_KINDS),
	disposition: oneOf(STEER_DISPOSITIONS),
	sentAt: STRING,
	senderKind: oneOf(STEER_SENDER_KINDS),
	coordinatorId: NULLABLE_STRING,
});

/** The component schemas plus the steer documents and `Run.workflowId`. */
export function withSteerSchemas(schemas: Record<string, JsonSchema>): Record<string, JsonSchema> {
	const run = schemas.Run ?? {};
	const properties = (run.properties ?? {}) as Record<string, JsonSchema>;
	return {
		...schemas,
		Run: {
			...run,
			properties: {
				...properties,
				workflowId: {
					...NULLABLE_STRING,
					description: "Workflow tag (operator view only; `POST /runs` `workflowId`).",
				},
			},
		},
		Steer: STEER,
		SteerSender: STEER_SENDER,
		SteerSummary: STEER_SUMMARY,
	};
}

const STEER_REQUEST: JsonSchema = {
	type: "object",
	additionalProperties: false,
	required: ["body"],
	properties: {
		body: { type: "string", description: `1 byte to ${STEER_BODY_MAX_BYTES} bytes of UTF-8.` },
		kind: {
			...oneOf(STEER_KINDS),
			description:
				"Omitted: operator guidance with `kindSource: default`. Required with `coordinatorId`. `scope-change` is always refused with a grant request.",
		},
		coordinatorId: {
			type: "string",
			pattern: "^crd_[0-9a-z]{12}$",
			description: "The sending coordinator; the run must be its worker (409 otherwise).",
		},
		fromActor: {
			type: "string",
			description: "The operator's display name; not with `coordinatorId`.",
		},
		questionId: {
			type: "string",
			pattern: "^qst_[0-9a-z]{12}$",
			description:
				"Required for `answer`: an open question of this run that is not a grant request.",
		},
		workflowId: {
			type: "string",
			minLength: 1,
			maxLength: WORKFLOW_ID_MAX_CHARS,
			description: "The sender's workflow; must equal the run's workflow tag when it has one.",
		},
		priority: oneOf(INBOX_PRIORITIES),
	},
};

const OPERATIONS: Record<string, Record<string, unknown>> = {
	"post /runs/{id}/steer": {
		requestBody: { required: true, content: json(STEER_REQUEST) },
		body: {
			type: "object",
			description:
				"`message` for a delivered steer; `grantRequest` (a questions-inbox question) for a refused scope change.",
			properties: {
				steer: ref("Steer"),
				message: { type: "object" },
				grantRequest: { type: "object" },
			},
			required: ["steer"],
		},
	},
	"get /runs/{id}/steers": {
		body: envelope({ steers: { type: "array", items: ref("Steer") } }),
	},
};

/** The generated paths with the steer operations' bodies filled in. */
export function withSteerOperations<T extends Record<string, unknown>>(paths: T): T {
	return withOperationDetails(paths as never, OPERATIONS) as T;
}
