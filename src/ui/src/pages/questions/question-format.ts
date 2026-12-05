import type { QuestionOption, QuestionState, QuestionView } from "@/api/question-types.ts";

/**
 * Pure formatting and validation for the questions inbox pages
 * (docs/design/questions-inbox.md §4). Kept out of the components so the
 * branches are unit-tested.
 */

/** Compact age of a question: "<1m", "42m", "5h", "3d". */
export function formatAge(iso: string, now: number): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "—";
	const minutes = Math.floor(Math.max(0, now - at) / 60_000);
	if (minutes < 1) return "<1m";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return `${hours}h`;
	return `${Math.floor(hours / 24)}d`;
}

/** The project's repository path when it is registered, else the raw id. */
export function projectLabelFor(projectId: string, gitUrls: ReadonlyMap<string, string>): string {
	const gitUrl = gitUrls.get(projectId);
	if (gitUrl === undefined) return projectId;
	return gitUrl.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "") || gitUrl;
}

/** Token text color for a question state label (open needs attention). */
export function stateTextClass(state: QuestionState): string {
	if (state === "open") return "text-(--color-warning)";
	return state === "answered" ? "text-(--color-success)" : "text-(--color-text-3)";
}

/** Only `http:` and `https:` links render as anchors (the server enforces it too). */
export function isSafeHref(url: string): boolean {
	try {
		const protocol = new URL(url).protocol;
		return protocol === "http:" || protocol === "https:";
	} catch {
		return false;
	}
}

export interface AnswerDraft {
	readonly optionId: string | null;
	readonly note: string;
	readonly labels: readonly string[];
}

/** The chosen option, or `undefined` while none is chosen. */
export function chosenOption(
	question: QuestionView,
	draft: AnswerDraft,
): QuestionOption | undefined {
	return question.options.find((o) => o.id === draft.optionId);
}

/** Why the draft cannot be sent yet, or `null` when it can. */
export function answerDraftProblem(question: QuestionView, draft: AnswerDraft): string | null {
	const option = chosenOption(question, draft);
	if (option === undefined) return "Choose an option.";
	if (option.noteRequired === true && draft.note.trim() === "") {
		return `"${option.label}" needs a note.`;
	}
	return null;
}

/** The request body for a draft (assumes `answerDraftProblem` returned null). */
export function answerBody(draft: AnswerDraft): {
	optionId: string;
	note?: string;
	labels: string[];
} {
	return {
		optionId: draft.optionId ?? "",
		...(draft.note.trim() !== "" ? { note: draft.note } : {}),
		labels: [...draft.labels],
	};
}

/**
 * Text color for a danger `Alert` on the questions pages. The shared variant
 * pairs its solid-fill ink with a 10% tint, which is nearly invisible in the
 * light theme. The body text token keeps refusal messages readable in both
 * themes. The fix is scoped here so no other page's baseline moves.
 */
export const READABLE_DANGER = "text-(--color-text)";
