import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { questionsApi } from "@/api/client.ts";
import type { QuestionReply, QuestionView } from "@/api/question-types.ts";
import { OperatorOnly } from "@/components/operator-only.tsx";
import { Alert } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { formatError } from "@/lib/format-error.ts";
import { cn } from "@/lib/utils.ts";
import {
	type AnswerDraft,
	answerBody,
	answerDraftProblem,
	chosenOption,
	READABLE_DANGER,
} from "../questions/question-format.ts";

/**
 * The answer form of an open question (docs/design/questions-inbox.md §4).
 * Answer posts `{optionId, note?, labels}`; Withdraw posts `by: "console"`
 * with the same note as its reason. The draft survives a refused request
 * (409 or 422) so the operator can fix it and send again.
 */
export function AnswerForm(props: {
	question: QuestionView;
	onSettled: (reply: QuestionReply) => void;
}) {
	// Answer and withdraw are `dispatch` routes: a caller without it never
	// sees the controls (warren-f53e).
	return (
		<OperatorOnly>
			<AnswerFormBody {...props} />
		</OperatorOnly>
	);
}

function AnswerFormBody({
	question,
	onSettled,
}: {
	question: QuestionView;
	onSettled: (reply: QuestionReply) => void;
}) {
	const [draft, setDraft] = useState<AnswerDraft>({ optionId: null, note: "", labels: [] });
	const [confirmWithdraw, setConfirmWithdraw] = useState(false);
	const answer = useMutation({
		mutationFn: () => questionsApi.answer(question.id, answerBody(draft)),
		onSuccess: onSettled,
	});
	const withdraw = useMutation({
		mutationFn: () => questionsApi.withdraw(question.id, draft.note),
		onSuccess: onSettled,
	});
	const problem = answerDraftProblem(question, draft);
	const option = chosenOption(question, draft);
	const pending = answer.isPending || withdraw.isPending;
	const failure = answer.error ?? withdraw.error;

	return (
		<section className="flex flex-col gap-4 rounded-md border border-(--color-border) bg-(--color-surface) p-4">
			<OptionGroup
				question={question}
				selected={draft.optionId}
				onSelect={(optionId) => setDraft({ ...draft, optionId })}
			/>
			<div className="flex flex-col gap-2">
				<Label htmlFor="question-note">
					Note{option?.noteRequired === true ? " (required for this option)" : " (optional)"}
				</Label>
				<Textarea
					id="question-note"
					rows={4}
					value={draft.note}
					onChange={(e) => setDraft({ ...draft, note: e.target.value })}
					placeholder="Sent with your answer, or as the reason when you withdraw."
				/>
			</div>
			{question.labels.length > 0 ? (
				<fieldset className="flex flex-col gap-2">
					<legend className="pb-2 font-medium text-sm">Labels</legend>
					{question.labels.map((label) => (
						<div key={label.id} className="flex items-center gap-2">
							<Input
								id={`question-label-${label.id}`}
								type="checkbox"
								className="h-4 w-4 shrink-0 p-0 accent-(--color-primary) shadow-none"
								checked={draft.labels.includes(label.id)}
								onChange={(e) =>
									setDraft({
										...draft,
										labels: e.target.checked
											? [...draft.labels, label.id]
											: draft.labels.filter((l) => l !== label.id),
									})
								}
							/>
							<Label htmlFor={`question-label-${label.id}`} className="font-normal">
								{label.label}
							</Label>
						</div>
					))}
				</fieldset>
			) : null}
			{failure ? (
				<Alert variant="danger" className={READABLE_DANGER} title="The server refused this">
					{formatError(failure)}
				</Alert>
			) : null}
			<div className="flex flex-wrap items-center gap-2">
				<Button disabled={problem !== null || pending} onClick={() => answer.mutate()}>
					{answer.isPending ? "Answering…" : "Answer"}
				</Button>
				{confirmWithdraw ? (
					<>
						<Button variant="destructive" disabled={pending} onClick={() => withdraw.mutate()}>
							{withdraw.isPending ? "Withdrawing…" : "Confirm withdraw"}
						</Button>
						<Button variant="ghost" disabled={pending} onClick={() => setConfirmWithdraw(false)}>
							Keep open
						</Button>
					</>
				) : (
					<Button variant="outline" disabled={pending} onClick={() => setConfirmWithdraw(true)}>
						Withdraw
					</Button>
				)}
				{problem !== null ? <span className="text-(--color-text-3) text-xs">{problem}</span> : null}
			</div>
		</section>
	);
}

function OptionGroup({
	question,
	selected,
	onSelect,
}: {
	question: QuestionView;
	selected: string | null;
	onSelect: (optionId: string) => void;
}) {
	return (
		<div className="flex flex-col gap-2" role="radiogroup" aria-label="Options">
			<span className="font-medium text-sm">Options</span>
			{question.options.map((o) => {
				const isSelected = selected === o.id;
				return (
					<Button
						key={o.id}
						type="button"
						variant="outline"
						role="radio"
						aria-checked={isSelected}
						onClick={() => onSelect(o.id)}
						className={cn(
							"h-auto w-full flex-col items-start gap-1 whitespace-normal px-3 py-2 text-left",
							isSelected && "border-(--color-primary) bg-(--color-surface-raised)",
						)}
					>
						<span className="flex flex-wrap items-center gap-2">
							<span className="font-medium text-(--color-text) text-sm">{o.label}</span>
							{o.id === question.recommendedOptionId ? (
								<Badge variant="outline">Recommended</Badge>
							) : null}
							{o.noteRequired === true ? (
								<span className="text-(--color-text-3) text-xs">needs a note</span>
							) : null}
						</span>
						{o.description !== undefined ? (
							<span className="font-normal text-(--color-text-2) text-xs">{o.description}</span>
						) : null}
					</Button>
				);
			})}
		</div>
	);
}
