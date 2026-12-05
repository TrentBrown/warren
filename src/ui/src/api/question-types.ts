// Questions-inbox wire types (docs/design/questions-inbox.md). The shapes are
// defined once in `src/core/wire-question.ts` and re-exported here — this
// module declares only UI request/response wrappers, never a second copy of
// the wire vocabulary.

export type {
	QuestionAnswer,
	QuestionLabel,
	QuestionLink,
	QuestionOption,
	QuestionOutcome,
	QuestionState,
	QuestionView,
	QuestionWithdrawal,
} from "../../../core/wire.ts";

import type { QuestionView } from "../../../core/wire.ts";

/** `{question}`: the body of every single-question route. */
export interface QuestionReply {
	question: QuestionView;
}

/** `POST /questions/:id/answer` input. */
export interface QuestionAnswerInput {
	optionId: string;
	note?: string;
	labels?: string[];
}
