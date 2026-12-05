/**
 * Questions-inbox fixture rows (docs/design/questions-inbox.md): one open
 * question with a recommended option, a note-required option, a label and a
 * link, and one answered question with outcomes, so the Needs input list and
 * both question-page arms render with populated data.
 */

import type { Repos } from "../../src/db/repos/index.ts";
import { fxId, minutesAgo } from "./fixture-runs.ts";

export interface FixtureQuestionIds {
	readonly open: string;
	readonly answered: string;
}

const OPTIONS = [
	{
		id: "extend-allowance",
		label: "Extend by 2",
		description: "Adds two continuations and resumes the run.",
	},
	{
		id: "direction",
		label: "Give direction",
		description: "Resume with your guidance. Requirements stay unchanged.",
		noteRequired: true,
	},
	{ id: "stop", label: "Stop", description: "Cancel the workflow." },
];

const LABELS = [{ id: "false-block", label: "This park was a false block" }];

export async function seedQuestions(repos: Repos, projectId: string): Promise<FixtureQuestionIds> {
	const open = fxId("qst", 1);
	const answered = fxId("qst", 2);
	const askedOpen = minutesAgo(26 * 60).toISOString();
	const askedAnswered = minutesAgo(3 * 60).toISOString();
	const answeredAt = minutesAgo(2 * 60).toISOString();
	const base = {
		projectId,
		runId: fxId("run", 104),
		options: OPTIONS,
		recommendedOptionId: "extend-allowance",
		labels: LABELS,
		links: [{ label: "Issue", url: "https://github.com/warren-acceptance/sample/issues/12" }],
		withdrawal: null,
	};
	await repos.questions.insertIfAbsent({
		...base,
		id: open,
		externalKey: "fixture:wf-1:park-1",
		title: "The run used its continuation allowance. Extend it?",
		body: "The workflow parked after 4 continuations.\n\nBlockers\n- continuation allowance exhausted\n- CI is green on the last push",
		state: "open",
		answer: null,
		createdAt: askedOpen,
		updatedAt: askedOpen,
	});
	await repos.questions.insertIfAbsent({
		...base,
		id: answered,
		externalKey: "fixture:wf-2:park-1",
		title: "The review found a missing migration. How should the run continue?",
		body: "The boundary review failed on a missing down migration.",
		state: "answered",
		answer: {
			optionId: "direction",
			note: "Add the down migration and rerun the review.",
			labels: [],
			revision: 1,
			answeredAt,
		},
		createdAt: askedAnswered,
		updatedAt: answeredAt,
	});
	await repos.questions.insertOutcomeIfAbsent({
		questionId: answered,
		key: "answer",
		body: "Applied: resumed the workflow from its checkpoint with your guidance.",
		links: [{ label: "Comment", url: "https://github.com/warren-acceptance/sample/issues/12" }],
		createdAt: minutesAgo(100).toISOString(),
	});
	return { open, answered };
}
