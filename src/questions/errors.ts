/**
 * Questions-inbox errors (docs/design/questions-inbox.md). The HTTP status
 * of each lives in `warrenStatusFor` (`src/server/errors.ts`):
 *
 *   - `QuestionInputRejectedError` → 422. Well-formed input that the
 *     question refuses: an unknown option or label, a missing required note,
 *     or text that matches a secret pattern. Nothing is stored.
 *   - `QuestionOutcomeConflictError` → 409. An outcome key reused with a
 *     different body or links, or a question at its outcome cap.
 *
 * A question that is no longer open raises the shared
 * `StateTransitionError` (409); an unknown id raises `NotFoundError` (404).
 */

import { WarrenError } from "../core/errors.ts";

export class QuestionInputRejectedError extends WarrenError {
	readonly code = "question_input_rejected";
}

export class QuestionOutcomeConflictError extends WarrenError {
	readonly code = "question_outcome_conflict";
}
