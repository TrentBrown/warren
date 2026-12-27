import { expect, test } from "bun:test";
import type { QuestionView } from "../../core/wire.ts";
import { call, seedQuestion } from "../../server/handlers/questions.test-helpers.ts";
import { invokeCli, startWorkerFixture } from "./questions.test-helpers.ts";

const projectId = "prj_000000000000";

// Supply the entire argv, including the JSON request. An implicit trailing
// --json in the helper would hide a swallowed leading --json.
test.each([
	{ prefix: ["--output", "--json"], suffix: ["--output=json"] },
	{ prefix: ["--output", "--json"], suffix: [] },
	{ prefix: ["--output", "--output=json"], suffix: ["--json"] },
	{ prefix: ["--json", "--output="], suffix: ["--output", "json"] },
	{ prefix: ["--output", "bad", "--json"], suffix: ["--output=json"] },
	{ prefix: ["--output=bad", "--output=json"], suffix: [] },
	{ prefix: ["--json", "--output"], suffix: [] },
	{ prefix: ["--output=pretty", "--json"], suffix: ["--output=json"] },
	{ prefix: ["--output", "ndjson"], suffix: ["--json", "--output=json"] },
	{ prefix: ["--json"], suffix: ["--output=bad", "--output=json"] },
])(
	"rejects malformed question output flags %j before writing",
	async ({ prefix, suffix }) => {
		const { server, runId } = await startWorkerFixture(projectId);
		try {
			const q = await seedQuestion(server.base, {
				projectId,
				runId,
				externalKey: "report-format",
				title: "Report format",
				body: "Choose a format",
				options: [
					{ id: "csv", label: "CSV" },
					{ id: "json", label: "JSON" },
				],
				recommendedOptionId: "csv",
				labels: [],
				links: [],
			});
			const answer = ["questions", "answer", q.id, "--option", "csv"];
			const result = await invokeCli(server.base, [...prefix, ...answer, ...suffix]);
			const stored = await call<{ question: QuestionView }>(server.base, `/questions/${q.id}`);
			expect(stored.status).toBe(200);
			expect({ code: result.code, answer: stored.body.question.answer }).toEqual({
				code: 2,
				answer: null,
			});
			expect(stored.body.question).toEqual(q);
			expect(result.err).toContain("--output");
			expect(JSON.parse(result.out)).toMatchObject({
				schema: "warren.cli/v1",
				type: "error",
				exitCode: 2,
				error: { code: "usage_error", message: expect.stringContaining("--output") },
			});
			// A valid retry on the same open question must still work.
			const retry = await invokeCli(server.base, ["--output", "json", ...answer, "--output=json"]);
			expect(retry.code).toBe(0);
			expect(JSON.parse(retry.out).data.question.answer).toMatchObject({
				optionId: "csv",
				revision: 1,
			});
		} finally {
			await server.stop();
		}
	},
	20000,
);
