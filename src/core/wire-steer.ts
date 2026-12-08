/**
 * The steering-authority wire vocabulary (docs/design/steering-authority.md).
 *
 * A sibling of `./wire.ts`, imported directly like `./wire-coordinator.ts`:
 * the browser UI has no steer-record surface, so a re-export would only pull
 * this module into the UI build. `src/core/` imports only itself.
 *
 * Every `POST /runs/:id/steer` writes one steer record: which principal
 * authenticated, which sender it asserted, the kind, the body, the linked
 * question, the run's and the sender's workflows, and what Warren did with it.
 */

import type { ActorKind } from "./wire-actor.ts";
import type { InboxPriority } from "./wire-inbox.ts";

/**
 * What a steer is. `answer` answers an open question (linked by
 * `questionId`); `guidance` stays inside the run's mandate; `scope-change`
 * asks to change the mandate and is always refused with a grant request.
 */
export const STEER_KINDS = ["answer", "guidance", "scope-change"] as const;
export type SteerKind = (typeof STEER_KINDS)[number];

/** Whether the sender stated the kind, or an operator request defaulted it to guidance. */
export const STEER_KIND_SOURCES = ["declared", "default"] as const;
export type SteerKindSource = (typeof STEER_KIND_SOURCES)[number];

/**
 * What Warren did: `delivered` to the run's inbox, `refused` (a scope
 * change, with a grant request filed), or `failed` (the runtime refused the
 * delivery after the record was written).
 */
export const STEER_DISPOSITIONS = ["delivered", "refused", "failed"] as const;
export type SteerDisposition = (typeof STEER_DISPOSITIONS)[number];

/**
 * How far Warren verified the sender. Under one operator token every sender
 * is an assertion by the authenticated principal; a coordinator sender is
 * existence-checked. A later per-sender credential can add `authenticated`.
 */
export const STEER_SENDER_VERIFICATIONS = ["asserted"] as const;
export type SteerSenderVerification = (typeof STEER_SENDER_VERIFICATIONS)[number];

/** Who a principal says sent a steer: a coordinator, or the human operator. */
export const STEER_SENDER_KINDS = ["coordinator", "operator"] as const;
export type SteerSenderKind = (typeof STEER_SENDER_KINDS)[number];

/** The sender a principal asserted. */
export type SteerSender =
	| {
			readonly kind: "coordinator";
			readonly coordinatorId: string;
			readonly label: string | null;
			readonly verification: SteerSenderVerification;
	  }
	| {
			readonly kind: "operator";
			/** The unverified display name from `fromActor`, or null. */
			readonly name: string | null;
			readonly verification: SteerSenderVerification;
	  };

/** One steer record (`GET /runs/:id/steers`, `POST /runs/:id/steer`). */
export interface SteerView {
	/** `stc_` plus 12 base32 characters. */
	readonly id: string;
	readonly runId: string;
	/** ISO 8601, server clock. */
	readonly sentAt: string;
	/** The authenticated actor kind (`operator` today). */
	readonly principal: ActorKind;
	readonly sender: SteerSender;
	readonly kind: SteerKind;
	readonly kindSource: SteerKindSource;
	readonly body: string;
	/** The open question an `answer` answers; null for other kinds. */
	readonly questionId: string | null;
	/** The sender's own workflow ID (for example GateReeve's), or null. */
	readonly workflowId: string | null;
	/** The run's coordinator tag when the steer was sent, or null. */
	readonly runCoordinatorId: string | null;
	/** The run's dispatch-time workflow tag, or null. */
	readonly runWorkflowId: string | null;
	readonly priority: InboxPriority;
	readonly disposition: SteerDisposition;
	/** The inbox message ID of a delivered steer; else null. */
	readonly messageId: string | null;
	/** The grant request filed for a refused scope change; else null. */
	readonly grantQuestionId: string | null;
}

/** One entry in a coordinator worker's `steers` list. */
export interface SteerSummary {
	readonly id: string;
	readonly kind: SteerKind;
	readonly disposition: SteerDisposition;
	readonly sentAt: string;
	readonly senderKind: SteerSenderKind;
	readonly coordinatorId: string | null;
}

/** Steers one run may hold; the next is refused (409 `run_steer_limit`). */
export const RUN_STEER_LIMIT = 500;

/** Maximum steer body, in UTF-8 bytes. */
export const STEER_BODY_MAX_BYTES = 16 * 1024;

/** Maximum `workflowId` length, in characters (steer and dispatch). */
export const WORKFLOW_ID_MAX_CHARS = 200;

/** Maximum operator display name (`fromActor`), in characters. */
export const STEER_FROM_ACTOR_MAX_CHARS = 200;

/** The `externalKey` prefix of the grant request a refused scope change files. */
export const STEER_GRANT_KEY_PREFIX = "warren-steer:";
