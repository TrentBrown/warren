/** Exercise the real CLI and Warren routes without dispatching a worker. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { QuestionView } from "../../core/wire.ts";
import {
	call,
	type QuestionsServer,
	seedQuestion,
} from "../../server/handlers/questions.test-helpers.ts";

import { invokeQuestions, startWorkerFixture } from "./questions.test-helpers.ts";

const projectId = "prj_000000000000";
let server: QuestionsServer;
let runId: string;

beforeEach(async () => {
	({ server, runId } = await startWorkerFixture(projectId));
});

afterEach(async () => {
	await server.stop();
});

function ask(key: string, worker: string | null = runId) {
	return seedQuestion(server.base, {
		projectId,
		runId: worker ?? undefined,
		externalKey: key,
		title: "Choose a format",
		body: "How should the report be formatted?",
		options: [
			{ id: "csv", label: "CSV" },
			{ id: "custom", label: "Custom", description: "Describe the format", noteRequired: true },
		],
		recommendedOptionId: "csv",
		labels: [],
		links: [],
	});
}

async function cli(args: string[], errorCode?: string, exit = 1) {
	const { code, out, err } = await invokeQuestions(server.base, args);
	expect(code, err).toBe(errorCode ? exit : 0);
	const record = JSON.parse(out);
	expect(record.schema).toBe("warren.cli/v1");
	if (errorCode) {
		expect(record).toMatchObject({ type: "error", exitCode: exit, error: { code: errorCode } });
	} else {
		expect(record.type).toBe("result");
	}
	return record.data as unknown;
}

async function read(id: string): Promise<QuestionView> {
	const response = await call<{ question: QuestionView }>(server.base, `/questions/${id}`);
	expect(response.status).toBe(200);
	return response.body.question;
}

// The keyed format decision is the sole effect. A second poll replays it.
async function consume(id: string) {
	const { answer } = await read(id);
	if (answer === null) throw new Error("No decision to consume");
	const key = `format-${answer.revision}`;
	const body = `${answer.optionId}: ${answer.note}`;
	const reply = await call(server.base, `/questions/${id}/outcome`, {
		body: { key, body, links: [] },
	});
	return reply.status;
}

describe("questions CLI lifecycle", () => {
	test("relays a specific choice and shows one controller outcome after two polls", async () => {
		const first = await ask("one");
		await ask("unlinked", null);
		await ask("unrelated", "run_000000000002");
		const other = await ask("two");
		expect(await cli(["--state", "open", "--run", runId])).toEqual({
			questions: [first, other],
			possiblyTruncated: false,
		});
		expect(await cli(["show", first.id])).toEqual({ question: first });
		const note = "  Markdown\nwith headers  ";
		const args = ["answer", first.id, "--option", "custom", "--note", note];
		const result = await cli(args);
		const stored = await read(first.id);
		expect(result).toEqual({ question: stored });
		expect(stored.answer).toMatchObject({ optionId: "custom", note, revision: 1 });
		await cli(args, "state_transition_error");
		await cli(["answer", first.id, "--option", "csv"], "state_transition_error");
		expect(await consume(first.id)).toBe(201);
		expect(await consume(first.id)).toBe(200);
		const final = await read(first.id);
		expect(final.answer).toEqual(stored.answer);
		expect(final.outcomes).toHaveLength(1);
		expect(final.outcomes[0]).toMatchObject({ key: "format-1", body: `custom: ${note}` });
		expect(await cli(["show", first.id])).toEqual({ question: final });
		expect(await cli(["list", "--run", runId, "--state", "open"])).toEqual({
			questions: [other],
			possiblyTruncated: false,
		});
	}, 20000);

	test.each([
		"--note=Use the CSV headers",
		"--note= Use the CSV headers",
		"--state=open",
		"--output=json pretty",
		"--note=Describe the format in one sentence",
		"--output=json keeps the output machine-readable",
		"--option=Save as CSV",
		"--state=open ",
		"--state",
		"--run",
		"--help",
		"-V",
	])(
		"refuses ambiguous %s without writing and accepts it attached",
		async (note) => {
			const q = await ask("ambiguous");
			const args = ["answer", q.id, "--option", "custom"];
			const { code, out, err } = await invokeQuestions(server.base, [...args, "--note", note]);
			expect(code).toBe(2);
			expect(JSON.parse(out)).toMatchObject({
				type: "error",
				error: { code: "usage_error", message: expect.stringContaining("--note=TEXT") },
			});
			expect(err).toContain("--note=TEXT");
			expect(await read(q.id)).toEqual(q);
			await cli([...args, `--note=${note}`]);
			expect((await read(q.id)).answer?.note).toBe(note);
		},
		20000,
	);

	test.each(["--token", "--url", "--option", "--state", "--run", "--output"])(
		"refuses an incomplete %s before a note instead of losing it",
		async (flag) => {
			const q = await ask("missing-operand");
			const args = ["answer", q.id, "--option", "csv", flag];
			for (const note of [["--note", "retain these headers"], ["--note=retain these headers"]]) {
				const { code, out } = await invokeQuestions(server.base, [...args, ...note]);
				expect({ code, answer: (await read(q.id)).answer }).toEqual({ code: 2, answer: null });
				expect(JSON.parse(out).error.code).toBe("usage_error");
			}
		},
		20000,
	);

	test("keeps incomplete, duplicate and unexpected flags out of an answer", async () => {
		const q = await ask("flags");
		const args = ["answer", q.id, "--option", "custom"];
		await cli([...args, "--note"], "usage_error", 2);
		await cli([...args, "--unexpected"], "usage_error", 2);
		await cli([...args, "--note", "first", "--note=second note"], "usage_error", 2);
		for (const flag of ["--option=csv", "--state=open", `--run=${runId}`, `--run=${runId} `]) {
			await cli([...args, "--note", flag], "usage_error", 2);
		}
		expect(await read(q.id)).toEqual(q);
	}, 20000);

	test.each([
		"--format=csv matches the downstream import",
		"--format= csv matches the downstream import",
		"--unexpected",
		"- keep both headers",
		"-V enables verbose output",
	])(
		"preserves separate prose %s",
		async (note) => {
			const q = await ask("prose");
			await cli(["answer", q.id, "--option", "custom", "--note", note]);
			expect((await read(q.id)).answer?.note).toBe(note);
		},
		20000,
	);

	test("rejects a missing run operand in both list forms", async () => {
		await cli(["--run", "--unexpected"], "usage_error", 2);
		await cli(["list", "--run", "--unexpected"], "usage_error", 2);
	}, 20000);

	test("leaves rejected inputs open and refuses a stale choice after withdrawal", async () => {
		const q = await ask("stale");
		const args = ["answer", q.id];
		await cli(args, "usage_error", 2);
		await cli([...args, "--option", "csv", "--option", "custom"], "usage_error", 2);
		await cli([...args, "--option", "unknown"], "question_input_rejected");
		await cli([...args, "--option", "custom"], "question_input_rejected");
		expect(await read(q.id)).toEqual(q);
		const path = `/questions/${q.id}/withdraw`;
		expect((await call(server.base, path, { body: { by: "controller" } })).status).toBe(200);
		await cli([...args, "--option", "csv"], "state_transition_error");
		expect(await read(q.id)).toMatchObject({ state: "withdrawn", answer: null });
		await cli(["show", "qst_000000000000"], "not_found");
	}, 20000);
});
