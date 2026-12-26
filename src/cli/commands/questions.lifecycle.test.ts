/** Exercise the real CLI and Warren routes without dispatching a worker. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { QuestionView } from "../../core/wire.ts";
import {
	call,
	type QuestionsServer,
	seedQuestion,
	startQuestionsServer,
} from "../../server/handlers/questions.test-helpers.ts";

const projectId = "prj_000000000000";
let server: QuestionsServer;
let runId: string;

beforeEach(async () => {
	server = await startQuestionsServer();
	await server.repos.projects.create({
		id: projectId,
		gitUrl: "https://example.org/fixture.git",
		localPath: "/fixture",
		defaultBranch: "main",
	});
	const run = await server.repos.runs.create({
		projectId,
		agentName: "fixture",
		prompt: "fixture",
		trigger: "cli",
		renderedAgentJson: {},
	});
	runId = run.id;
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

async function invoke(args: string[]) {
	const main = join(import.meta.dir, "../main.ts");
	const proc = Bun.spawn(
		["bun", "--env-file=/dev/null", main, "questions", ...args, "--url", server.base, "--json"],
		{
			env: { PATH: process.env.PATH, WARREN_CLIENT_CONFIG: "/nonexistent/client.json" },
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const [code, out, err] = await Promise.all([
		proc.exited,
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	return { code, out, err };
}

async function cli(args: string[], errorCode?: string, exit = 1) {
	const { code, out, err } = await invoke(args);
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

	test("keeps help and other flags out of an immutable answer note", async () => {
		const q = await ask("flags");
		const args = ["answer", q.id, "--option", "custom"];
		const help = await invoke([...args, "--note", "--help"]);
		expect(help.code).toBe(0);
		expect(help.out).toContain("Usage: warren questions answer");
		await cli([...args, "--note"], "usage_error", 2);
		await cli([...args, "--unexpected"], "usage_error", 2);
		for (const flag of [
			"--option=csv",
			"--option=Save as CSV",
			"--state=open",
			"--state=open ",
			`--run=${runId}`,
			`--run=${runId} `,
		]) {
			await cli([...args, "--note", flag], "usage_error", 2);
		}
		const note = "--note=Describe the format in one sentence";
		await cli([...args, "--note", "first", note], "usage_error", 2);
		expect(await read(q.id)).toEqual(q);
		await cli([...args, "--note=--state=open"]);
		expect((await read(q.id)).answer?.note).toBe("--state=open");
		const { id } = await ask("literal-note");
		await cli(["answer", id, "--option", "custom", `--note=${note}`]);
		expect((await read(id)).answer?.note).toBe(note);
	}, 20000);

	test("preserves separate dash-prefixed text without applying list filters", async () => {
		for (const note of [
			"--state",
			"--run",
			"--unexpected",
			"- keep both headers",
			"-V enables verbose output",
			"--output=json keeps the output machine-readable",
			"--note=Describe the format in one sentence",
		]) {
			const q = await ask(note);
			await cli(["answer", q.id, "--option", "custom", "--note", note]);
			expect((await read(q.id)).answer?.note).toBe(note);
		}
	}, 20000);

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
