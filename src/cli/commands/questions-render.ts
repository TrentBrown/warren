import type { QuestionView } from "../../core/wire.ts";

// Question content is supplied by an external controller. Keep raw text in JSON.
export function plain(text: string): string {
	return text.replace(/(?!\n)\p{Cc}/gu, " ");
}

export function detail(q: QuestionView): string {
	return plain(
		[
			`${q.id}  ${q.state}  ${q.projectId}  ${q.runId ?? "(no run)"}`,
			q.title,
			q.body,
			...q.options.map((o) =>
				[
					`  ${o.id}  ${o.label}`,
					o.id === q.recommendedOptionId ? "(recommended)" : "",
					o.noteRequired ? "(note required)" : "",
					o.description,
				]
					.filter(Boolean)
					.join(" "),
			),
			...(q.answer ? [`Answer: ${q.answer.optionId}  ${q.answer.note ?? ""}`] : []),
			...q.outcomes.map((o) => `Outcome ${o.key}: ${o.body}`),
		].join("\n"),
	);
}
