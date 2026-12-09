/**
 * SDK types and calls for steering authority
 * (docs/design/steering-authority.md), split out of `./client.ts` and
 * `./types.ts` (file-size budget). `WarrenClient.steer` posts a steer; the
 * server records who sent it, what kind it is and what Warren did with it.
 */

import type { InboxPriority, QuestionView } from "../core/wire.ts";
import type { SteerKind, SteerView } from "../core/wire-steer.ts";
import type { WarrenClient } from "./client.ts";
import type { InboxMessage } from "./types.ts";

export type {
	SteerDisposition,
	SteerKind,
	SteerKindSource,
	SteerSender,
	SteerSummary,
	SteerView,
} from "../core/wire-steer.ts";

/** `POST /runs/:id/steer` body. */
export interface SteerRunInput {
	/** The message, as the sender wrote it (1 byte to 16 KiB of UTF-8). */
	body: string;
	/** Omitted means operator guidance (`kindSource: "default"`); a coordinator must state it. */
	kind?: SteerKind;
	/** The sending coordinator (`crd_…`); the run must be its worker. Omit for the operator. */
	coordinatorId?: string;
	/** The operator's unverified display name; not with `coordinatorId`. */
	fromActor?: string;
	/** The open question an `answer` answers (`qst_…`); answers only. */
	questionId?: string;
	/** The sender's own workflow ID; must match the run's workflow tag when it has one. */
	workflowId?: string;
	priority?: InboxPriority;
}

/** `POST /runs/:id/steer` 200 body. */
export interface SteerRunResponse {
	steer: SteerView;
	/** The inbox message of a delivered steer. */
	message?: InboxMessage;
	/** The grant request filed for a refused scope change. */
	grantRequest?: QuestionView;
}

/** `GET /runs/:id/steers` body. */
export interface ListSteersResponse {
	steers: SteerView[];
}

/** `GET /runs/:id/steers` — every steer of the run, oldest first. */
export function listSteers(client: WarrenClient, runId: string): Promise<ListSteersResponse> {
	return client.request<ListSteersResponse>(`/runs/${encodeURIComponent(runId)}/steers`);
}
