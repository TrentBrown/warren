import { useQuery } from "@tanstack/react-query";
import { Inbox } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { projectsApi, questionsApi } from "@/api/client.ts";
import type { QuestionState, QuestionView } from "@/api/question-types.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { FilterPill, FilterPillGroup } from "@/components/ui/filter-pill.tsx";
import { Spinner } from "@/components/ui/spinner.tsx";
import { useNow } from "@/hooks/use-now.ts";
import { formatError } from "@/lib/format-error.ts";
import { QuestionStateLabel } from "./question-detail/question-record.tsx";
import { formatAge, projectLabelFor, READABLE_DANGER } from "./questions/question-format.ts";

/**
 * Needs input — the questions inbox list (docs/design/questions-inbox.md §4).
 * Questions a controller posted for the operator, oldest first, so the
 * longest wait is on top. Open questions by default; the state filter shows
 * the answered and withdrawn history. One responsive row list serves phone
 * and desktop.
 */

type StateFilter = QuestionState | "all";

const FILTERS: readonly { readonly value: StateFilter; readonly label: string }[] = [
	{ value: "open", label: "Open" },
	{ value: "answered", label: "Answered" },
	{ value: "withdrawn", label: "Withdrawn" },
	{ value: "all", label: "All" },
];

const EMPTY_COPY: Record<StateFilter, string> = {
	open: "Nothing needs your input right now.",
	answered: "No answered questions yet.",
	withdrawn: "No withdrawn questions.",
	all: "No questions have been posted yet.",
};

export function QuestionsPage() {
	const [filter, setFilter] = useState<StateFilter>("open");
	const questions = useQuery({
		queryKey: ["questions", filter],
		queryFn: ({ signal }) => questionsApi.list(filter, signal),
		refetchInterval: 30_000,
	});
	const projects = useQuery({
		queryKey: ["projects"],
		queryFn: ({ signal }) => projectsApi.list(signal),
	});
	const gitUrls = useMemo(
		() => new Map((projects.data?.projects ?? []).map((p) => [p.id, p.gitUrl])),
		[projects.data],
	);
	const now = useNow(60_000);

	return (
		<div className="flex min-h-full flex-col gap-4 px-3.5 pt-6 pb-12 md:px-6">
			<header className="flex flex-col gap-1">
				<h1 className="font-semibold text-(--color-text) text-xl tracking-tight">Needs input</h1>
				<p className="text-(--color-text-2) text-xs">
					Questions that paused automated work until you answer them.
				</p>
			</header>
			<FilterPillGroup aria-label="Question state">
				{FILTERS.map((f) => (
					<FilterPill
						key={f.value}
						active={filter === f.value}
						label={f.label}
						onClick={() => setFilter(f.value)}
					/>
				))}
			</FilterPillGroup>
			<QuestionList
				state={questions}
				filter={filter}
				render={(rows) => (
					<ul className="flex flex-col overflow-hidden rounded-md border border-(--color-border) bg-(--color-surface)">
						{rows.map((q) => (
							<QuestionRow
								key={q.id}
								question={q}
								project={projectLabelFor(q.projectId, gitUrls)}
								now={now}
							/>
						))}
					</ul>
				)}
			/>
		</div>
	);
}

function QuestionList({
	state,
	filter,
	render,
}: {
	state: ReturnType<typeof useQuery<{ questions: QuestionView[] }>>;
	filter: StateFilter;
	render: (rows: QuestionView[]) => React.ReactNode;
}) {
	if (state.isLoading) {
		return (
			<div className="flex justify-center py-12">
				<Spinner label="Loading questions" />
			</div>
		);
	}
	if (state.isError) {
		return (
			<Alert variant="danger" className={READABLE_DANGER} title="Could not load questions">
				{formatError(state.error)}
			</Alert>
		);
	}
	const rows = state.data?.questions ?? [];
	if (rows.length === 0) {
		return <EmptyState icon={Inbox} title={EMPTY_COPY[filter]} />;
	}
	return render(rows);
}

function QuestionRow({
	question,
	project,
	now,
}: {
	question: QuestionView;
	project: string;
	now: number;
}) {
	return (
		<li className="border-(--color-border) border-b last:border-b-0">
			<Link
				to={`/questions/${encodeURIComponent(question.id)}`}
				className="flex flex-col gap-1.5 px-3 py-3 hover:bg-(--color-surface-hover) md:flex-row md:items-center md:gap-4"
			>
				<span className="min-w-0 flex-1 break-words font-medium text-(--color-text) text-sm">
					{question.title}
				</span>
				<span className="flex shrink-0 items-center gap-2 text-(--color-text-3) text-xs">
					<QuestionStateLabel state={question.state} />
					<span className="min-w-0 truncate font-mono">{project}</span>
					<span className="font-mono" data-visual-mask title={question.createdAt}>
						{formatAge(question.createdAt, now)}
					</span>
				</span>
			</Link>
		</li>
	);
}
