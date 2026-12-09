/**
 * Steering-authority conflicts (docs/design/steering-authority.md). The HTTP
 * status lives in `warrenStatusFor` (`src/server/errors.ts`); each is a 409
 * that stores nothing.
 *
 * Malformed input raises the shared `ValidationError` (400); an unknown run,
 * coordinator or question raises `NotFoundError` (404).
 */

import { WarrenError } from "../core/errors.ts";

/** Every steer conflict; the server maps the base class to 409. */
export abstract class SteerConflictError extends WarrenError {}

/** The run already holds `RUN_STEER_LIMIT` steers. */
export class RunSteerLimitError extends SteerConflictError {
	readonly code = "run_steer_limit";
}

/** A coordinator sender may steer only its own workers. */
export class SteerNotCoordinatorWorkerError extends SteerConflictError {
	readonly code = "steer_not_coordinator_worker";
}

/** The steer's `workflowId` differs from the run's workflow tag. */
export class SteerWorkflowMismatchError extends SteerConflictError {
	readonly code = "steer_workflow_mismatch";
}

/** The answer's question is not open, belongs to another run, or is a grant request. */
export class SteerQuestionNotAnswerableError extends SteerConflictError {
	readonly code = "steer_question_not_answerable";
}
