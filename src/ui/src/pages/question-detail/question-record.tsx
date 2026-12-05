import type { QuestionLink, QuestionState, QuestionView } from "@/api/question-types.ts";
import { cn, formatTimestamp } from "@/lib/utils.ts";
import { isSafeHref, stateTextClass } from "../questions/question-format.ts";

/**
 * The read-only halves of the question page (docs/design/questions-inbox.md
 * §4): the recorded answer or withdrawal, and the outcomes the controller
 * appended after it. Bodies render as plain pre-wrapped text, never HTML.
 */

export function LinkList({ links }: { links: readonly QuestionLink[] }) {
	const safe = links.filter((l) => isSafeHref(l.url));
	if (safe.length === 0) return null;
	return (
		<ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
			{safe.map((l) => (
				<li key={`${l.label}:${l.url}`} className="min-w-0 max-w-full">
					<a
						href={l.url}
						target="_blank"
						rel="noreferrer noopener"
						className="break-all text-(--color-info) underline-offset-2 hover:underline"
					>
						{l.label}
					</a>
				</li>
			))}
		</ul>
	);
}

/** The question state as a mono, token-colored word. */
export function QuestionStateLabel({ state }: { state: QuestionState }) {
	return <span className={cn("font-medium font-mono", stateTextClass(state))}>{state}</span>;
}

export function PlainText({ text }: { text: string }) {
	return (
		<p className="whitespace-pre-wrap break-words text-(--color-text) text-sm leading-relaxed">
			{text}
		</p>
	);
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<section className="flex flex-col gap-3 rounded-md border border-(--color-border) bg-(--color-surface) p-4">
			<h2 className="font-semibold text-(--color-text-3) text-xs uppercase tracking-wider">
				{title}
			</h2>
			{children}
		</section>
	);
}

/** The answer or withdrawal record of a closed question. */
export function ClosedRecord({ question }: { question: QuestionView }) {
	if (question.answer !== null) {
		const a = question.answer;
		const option = question.options.find((o) => o.id === a.optionId);
		const labels = question.labels.filter((l) => a.labels.includes(l.id));
		return (
			<Section title="Answer">
				<p className="text-sm">
					<span className="font-medium text-(--color-text)">{option?.label ?? a.optionId}</span>
					<span className="text-(--color-text-3)" data-visual-mask>
						{" "}
						· {formatTimestamp(a.answeredAt)}
					</span>
				</p>
				{a.note !== null ? <PlainText text={a.note} /> : null}
				{labels.length > 0 ? (
					<p className="text-(--color-text-2) text-xs">
						Labels: {labels.map((l) => l.label).join(", ")}
					</p>
				) : null}
			</Section>
		);
	}
	if (question.withdrawal !== null) {
		const w = question.withdrawal;
		return (
			<Section title="Withdrawn">
				<p className="text-(--color-text-2) text-sm">
					Withdrawn by the {w.by === "console" ? "console" : "controller"}
					<span data-visual-mask> · {formatTimestamp(w.at)}</span>
				</p>
				{w.note !== null ? <PlainText text={w.note} /> : null}
			</Section>
		);
	}
	return null;
}

/** What the controller reported back, oldest first. */
export function OutcomeList({ question }: { question: QuestionView }) {
	if (question.outcomes.length === 0) {
		if (question.state === "open") return null;
		return (
			<Section title="Outcomes">
				<p className="text-(--color-text-3) text-sm">
					No outcome yet. The controller posts one after it acts on the answer.
				</p>
			</Section>
		);
	}
	return (
		<Section title="Outcomes">
			<ol className="flex flex-col gap-4">
				{question.outcomes.map((o) => (
					<li
						key={o.key}
						className="flex min-w-0 flex-col gap-2 border-(--color-border) border-l-2 pl-3"
					>
						<span className="font-mono text-(--color-text-3) text-xs">
							{o.key}
							<span data-visual-mask> · {formatTimestamp(o.createdAt)}</span>
						</span>
						<PlainText text={o.body} />
						<LinkList links={o.links} />
					</li>
				))}
			</ol>
		</Section>
	);
}
