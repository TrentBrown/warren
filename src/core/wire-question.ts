/**
 * The questions-inbox wire vocabulary (docs/design/questions-inbox.md).
 *
 * It sits in a sibling module of `./wire.ts`, which re-exports the whole
 * module. The canonical import path stays `src/core/wire.ts`. `src/core/`
 * imports nothing, so this module must stay dependency-free.
 *
 * A question is posted by an external controller that holds the operator
 * token. Warren stores the poster's options, labels and links as opaque
 * data and interprets none of them. The human answers or withdraws in the
 * console; the controller reads the answer and appends outcomes.
 */

/** Lifecycle of a question: `open`, then exactly one of `answered` or `withdrawn`. */
export const QUESTION_STATES = ["open", "answered", "withdrawn"] as const;
export type QuestionState = (typeof QUESTION_STATES)[number];

/** Membership predicate for {@link QUESTION_STATES}. */
export function isQuestionState(value: unknown): value is QuestionState {
	return typeof value === "string" && (QUESTION_STATES as readonly string[]).includes(value);
}

/** Who withdrew a question: the human in the console, or the posting controller. */
export const QUESTION_WITHDRAWN_BY = ["console", "controller"] as const;
export type QuestionWithdrawnBy = (typeof QUESTION_WITHDRAWN_BY)[number];

/** Membership predicate for {@link QUESTION_WITHDRAWN_BY}. */
export function isQuestionWithdrawnBy(value: unknown): value is QuestionWithdrawnBy {
	return typeof value === "string" && (QUESTION_WITHDRAWN_BY as readonly string[]).includes(value);
}

/** One answer option, as the poster declared it. */
export interface QuestionOption {
	readonly id: string;
	readonly label: string;
	readonly description?: string;
	/** When true, an answer choosing this option must carry a non-blank note. */
	readonly noteRequired?: boolean;
}

/** One optional checkbox the answerer may tick; opaque to Warren. */
export interface QuestionLabel {
	readonly id: string;
	readonly label: string;
}

/** One link shown with a question or an outcome (`http:` or `https:` only). */
export interface QuestionLink {
	readonly label: string;
	readonly url: string;
}

/** The recorded answer. Immutable once written; `revision` is 1. */
export interface QuestionAnswer {
	readonly optionId: string;
	readonly note: string | null;
	readonly labels: readonly string[];
	readonly revision: number;
	readonly answeredAt: string;
}

/** The recorded withdrawal. */
export interface QuestionWithdrawal {
	readonly by: QuestionWithdrawnBy;
	readonly note: string | null;
	readonly at: string;
}

/** One append-only outcome, unique per (question, key). */
export interface QuestionOutcome {
	readonly key: string;
	readonly body: string;
	readonly links: readonly QuestionLink[];
	readonly createdAt: string;
}

/** The question body every questions route returns. */
export interface QuestionView {
	readonly id: string;
	readonly projectId: string;
	readonly runId: string | null;
	readonly externalKey: string;
	readonly title: string;
	readonly body: string;
	readonly options: readonly QuestionOption[];
	readonly recommendedOptionId: string | null;
	readonly labels: readonly QuestionLabel[];
	readonly links: readonly QuestionLink[];
	readonly state: QuestionState;
	readonly answer: QuestionAnswer | null;
	readonly withdrawal: QuestionWithdrawal | null;
	readonly outcomes: readonly QuestionOutcome[];
	readonly createdAt: string;
	readonly updatedAt: string;
}
