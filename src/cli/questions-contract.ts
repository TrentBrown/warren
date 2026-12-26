/** The question inbox commands share the CLI's one-shot JSON envelope. */
export const QUESTION_COMMANDS = [
	...["questions", "questions list"].map((command) => ({
		command,
		result: "{questions: [question records], possiblyTruncated}",
		notes:
			"Oldest first. Warren applies `--state` before returning up to 500 questions. The CLI matches `--run` within that window. At the limit, `possiblyTruncated` is true even if the run has no visible matches.",
	})),
	{
		command: "questions show",
		result:
			"{question: {id, projectId, runId, externalKey, title, body, options, recommendedOptionId, labels, links, state, answer, withdrawal, outcomes, createdAt, updatedAt}}",
		notes: "Each option has an ID and label and may include a description and `noteRequired`.",
	},
	{
		command: "questions answer",
		result: "{question} as in questions show, with the recorded answer",
		notes:
			'Relay only the human\'s explicit `--option` and optional `--note`. For any text starting with a dash, use `--note=TEXT` (for example `--note=--state=open` or `--note="--note=Describe the format"`). After a bare `--note`, a Warren flag or flag assignment is ambiguous even when quoted. The CLI refuses it before writing. Other text, including `--format=csv for import`, can follow `--note` as one argument. Leave governed decisions and grants to their controller. Requires a matching standard run with no workflow tag. Warren refuses invalid choices, missing required notes and answers to closed questions. If delivery is uncertain, check `questions show` before acting.',
	},
] as const;
