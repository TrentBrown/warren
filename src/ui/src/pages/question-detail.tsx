import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SearchX } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { ApiError, projectsApi, questionsApi } from "@/api/client.ts";
import type { QuestionReply } from "@/api/question-types.ts";
import { Alert } from "@/components/ui/alert.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { Spinner } from "@/components/ui/spinner.tsx";
import { useNow } from "@/hooks/use-now.ts";
import { formatError } from "@/lib/format-error.ts";
import { AnswerForm } from "./question-detail/answer-form.tsx";
import {
	ClosedRecord,
	LinkList,
	OutcomeList,
	PlainText,
} from "./question-detail/question-record.tsx";
import { formatAge, projectLabelFor, stateBadgeVariant } from "./questions/question-format.ts";

/**
 * One question (docs/design/questions-inbox.md §4): the poster's body and
 * links, the answer form while it is open, then the recorded answer or
 * withdrawal and the outcomes the controller appends. Controllers link
 * humans here as `<baseUrl>/questions/<id>`; the server redirects that to
 * this hash route.
 */
export function QuestionDetailPage() {
	const { id = "" } = useParams<{ id: string }>();
	const qc = useQueryClient();
	const detail = useQuery({
		queryKey: ["questions", "detail", id],
		queryFn: ({ signal }) => questionsApi.get(id, signal),
		// Outcomes arrive after the answer; poll slowly so they appear.
		refetchInterval: 30_000,
	});
	const projects = useQuery({
		queryKey: ["projects"],
		queryFn: ({ signal }) => projectsApi.list(signal),
	});
	const now = useNow(60_000);

	if (detail.isLoading) {
		return (
			<div className="flex justify-center py-12">
				<Spinner label="Loading question" />
			</div>
		);
	}
	if (detail.isError || detail.data === undefined) {
		return <DetailError error={detail.error} />;
	}
	const q = detail.data.question;
	const gitUrls = new Map((projects.data?.projects ?? []).map((p) => [p.id, p.gitUrl]));
	const settle = (reply: QuestionReply) => {
		qc.setQueryData(["questions", "detail", id], reply);
		void qc.invalidateQueries({ queryKey: ["questions"] });
	};

	return (
		<div className="flex min-h-full max-w-3xl flex-col gap-4 px-3.5 pt-6 pb-12 md:px-6">
			<Link to="/questions" className="font-mono text-(--color-text-3) text-xs hover:underline">
				NEEDS INPUT /
			</Link>
			<header className="flex flex-col gap-2">
				<h1 className="break-words font-semibold text-(--color-text) text-xl tracking-tight">
					{q.title}
				</h1>
				<div className="flex flex-wrap items-center gap-2 text-(--color-text-3) text-xs">
					<Badge variant={stateBadgeVariant(q.state)}>{q.state}</Badge>
					<span className="font-mono">{projectLabelFor(q.projectId, gitUrls)}</span>
					{q.runId !== null ? <span className="font-mono">{q.runId}</span> : null}
					<span className="font-mono" data-visual-mask title={q.createdAt}>
						asked {formatAge(q.createdAt, now)} ago
					</span>
				</div>
			</header>
			<PlainText text={q.body} />
			<LinkList links={q.links} />
			{q.state === "open" ? (
				<AnswerForm question={q} onSettled={settle} />
			) : (
				<ClosedRecord question={q} />
			)}
			<OutcomeList question={q} />
		</div>
	);
}

function DetailError({ error }: { error: unknown }) {
	if (error instanceof ApiError && error.status === 404) {
		return (
			<EmptyState
				icon={SearchX}
				title="Question not found"
				description="It may have been posted to another Warren instance."
				action={
					<Link to="/questions" className="text-(--color-info) text-sm hover:underline">
						Back to Needs input
					</Link>
				}
			/>
		);
	}
	return (
		<div className="px-3.5 pt-6 md:px-6">
			<Alert variant="danger" title="Could not load this question">
				{formatError(error)}
			</Alert>
		</div>
	);
}
