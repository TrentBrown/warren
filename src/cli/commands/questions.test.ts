import { describe, expect, test } from "bun:test";
import { STEER_GRANT_KEY_PREFIX } from "../../core/wire-steer.ts";
import { QUESTION_LIMITS } from "../../questions/parse.ts";
import { captureContext, routedClient } from "./coordinator.test-helpers.ts";
import { runQuestion, runQuestions } from "./questions.ts";
import { bindQuestionNotes } from "./questions-options.ts";

const run = {
	id: "run_000000000001",
	projectId: "prj_000000000001",
	workflowId: null,
	deliveryMode: "standard",
};
const question = {
	id: "qst_000000000001",
	runId: run.id,
	projectId: run.projectId,
	externalKey: "format",
	title: "Format",
	body: "Choose\u001b[2J a format",
	state: "open",
	labels: [],
	options: [
		{ id: "csv", label: "CSV" },
		{ id: "custom", label: "Custom", noteRequired: true, description: "Describe it" },
	],
	recommendedOptionId: "csv",
	answer: null,
	outcomes: [],
};
const path = `/questions/${question.id}`;
const answered = {
	...question,
	state: "answered",
	answer: { optionId: "csv", note: null },
	outcomes: [{ key: "format", body: "Saved" }],
};

function setup(q = {}, worker = {}) {
	return routedClient({
		[`GET ${path}`]: [200, { question: { ...question, ...q } }],
		[`GET /runs/${run.id}`]: [200, { run: { ...run, ...worker } }],
		[`POST ${path}/answer`]: [200, { question: answered }],
	});
}

describe("questions", () => {
	test("binds notes before global parsing only for questions and respects the delimiter", () => {
		const args = ["--note", "-V enables verbose output"];
		for (const prefix of [[], ["--json"], ["--output", "json"], ["--output=pretty"]]) {
			const command = [...prefix, "questions", "answer", question.id];
			expect(bindQuestionNotes([...command, ...args])).toEqual([
				...command,
				"--note=-V enables verbose output",
			]);
			for (const flag of [
				"--help",
				"-h",
				"-V",
				"--version",
				"--json",
				"--token",
				"--url",
				"--option",
				"--note",
				"--note=another",
				"--note=two words",
				"--output=json pretty",
				"--state",
				"--run",
				"--",
				"--option=Save as CSV",
				"--state=open ",
				"--run=run_000000000001 ",
				"--token=multiple words",
				"--url=http://localhost/a b",
				"--state=open",
				"--run=run_000000000001",
				"--output=json",
				"--token=fixture",
				"--url=http://localhost",
				"--option=csv",
			]) {
				const tokens = [...command, "--note", flag];
				expect(bindQuestionNotes(tokens)).toEqual({
					error: expect.stringContaining("--note=TEXT"),
				});
			}
		}
		for (const prefix of [
			["questions", "--"],
			["steer", "questions"],
		]) {
			expect(bindQuestionNotes([...prefix, ...args])).toEqual([...prefix, ...args]);
		}
	});

	test("reports a full window even when the run filter finds nothing", async () => {
		const rows = Array.from({ length: QUESTION_LIMITS.listRows }, () => question);
		const deps = routedClient({ "GET /questions": [200, { questions: rows }] });
		const { context, out } = captureContext("json", "questions");
		await runQuestions(context, deps, { state: "answered", run: "run_000000000002" });
		expect(deps.requests[0]?.path).toBe("/questions?state=answered");
		expect(JSON.parse(out.join("")).data).toEqual({ questions: [], possiblyTruncated: true });
		const pretty = captureContext("pretty");
		await runQuestions(pretty.context, deps, {});
		expect(pretty.out.join("")).toContain("Results may be incomplete");
	});

	test("rejects bad usage before a request", async () => {
		const deps = setup();
		const { context } = captureContext();
		expect((await runQuestions(context, deps, { state: "bad" })).exitCode).toBe(2);
		expect((await runQuestions(context, deps, { run: " " })).exitCode).toBe(2);
		expect((await runQuestion(context, deps, "..")).exitCode).toBe(2);
		expect((await runQuestion(context, deps, question.id, { option: " " })).exitCode).toBe(2);
		expect(deps.requests).toEqual([]);
	});

	test("prints readable options and outcomes without terminal escapes", async () => {
		const { context, out } = captureContext("pretty");
		await runQuestion(context, setup(answered), question.id);
		const text = out.join("");
		for (const part of [
			"csv  CSV (recommended)",
			"custom  Custom (note required) Describe it",
			"Answer: csv",
			"Outcome format: Saved",
		]) {
			expect(text).toContain(part);
		}
		expect(text).not.toContain("\u001b");
	});

	test("posts one explicit ID without inventing a note or forwarding the run", async () => {
		const deps = setup();
		const { context, out } = captureContext("json", "questions answer");
		expect((await runQuestion(context, deps, question.id, { option: "csv" })).exitCode).toBe(0);
		expect(deps.requests.map((r) => r.path)).toEqual([path, `/runs/${run.id}`, `${path}/answer`]);
		expect(deps.requests.filter((r) => r.method === "POST")).toEqual([
			{ method: "POST", path: `${path}/answer`, body: { optionId: "csv" } },
		]);
		expect(JSON.parse(out.join("")).data).toEqual({ question: answered });
	});

	test("refuses grants, parks and unverified workers without writing", async () => {
		for (const deps of [
			setup({ runId: null }),
			setup({ externalKey: `${STEER_GRANT_KEY_PREFIX}1` }),
			setup({ labels: [{ id: "false-block" }] }),
			setup({}, { workflowId: "wf" }),
			setup({}, { deliveryMode: "governed" }),
			setup({}, { workflowId: undefined }),
			setup({}, { deliveryMode: undefined }),
			setup({}, { id: "other" }),
			setup({}, { projectId: "other" }),
		]) {
			const { context, out } = captureContext("json", "questions answer");
			expect((await runQuestion(context, deps, question.id, { option: "csv" })).exitCode).toBe(1);
			expect(JSON.parse(out.join("")).error.code).toBe("question_controller_required");
			expect(deps.requests.every((r) => r.method === "GET")).toBe(true);
		}
	});

	test("keeps the worker lookup error and directs operators to the owning controller", async () => {
		const deps = routedClient({ [`GET ${path}`]: [200, { question }] });
		const { context, out, err } = captureContext("json", "questions answer");
		expect((await runQuestion(context, deps, question.id, { option: "csv" })).exitCode).toBe(1);
		expect(JSON.parse(out.join("")).error).toMatchObject({
			code: "not_found",
			message: "no route",
			hint: expect.stringContaining("owning controller"),
		});
		expect(err.join("")).toContain("owning controller");
		expect(deps.requests.map((r) => r.path)).toEqual([path, `/runs/${run.id}`]);
	});

	test("propagates an operator refusal with no fallback", async () => {
		const deps = routedClient({
			[`GET ${path}`]: [403, { error: { code: "forbidden", message: "operator only" } }],
		});
		const { context, out } = captureContext("json", "questions answer");
		expect((await runQuestion(context, deps, question.id, { option: "csv" })).exitCode).toBe(4);
		expect(JSON.parse(out.join("")).error.code).toBe("forbidden");
		expect(deps.requests).toHaveLength(1);
	});
});
