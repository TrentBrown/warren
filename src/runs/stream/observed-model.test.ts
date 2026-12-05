import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openDatabase, type WarrenDb } from "../../db/client.ts";
import { createRepos, type Repos } from "../../db/repos/index.ts";
import { RunEventBroker } from "../events.ts";
import { bridgeRunStream } from "./bridge.ts";
import { initEnvelopeModel, recordObservedModel } from "./observed-model.ts";
import { claudeResult, evt, makeProvider, source } from "./test-helpers.ts";

const DECLARED = "claude-sonnet-4-6";
const ACTUAL = "claude-sonnet-5-5";

const init = (model: unknown) => ({ type: "system", subtype: "init", model, session_id: "s" });

describe("initEnvelopeModel (warren#7)", () => {
	test("reads the model off a system/init envelope, trimmed", () => {
		expect(initEnvelopeModel(init(` ${ACTUAL} `))).toBe(ACTUAL);
	});

	test("ignores other envelopes, a missing or non-string model, and a blank one", () => {
		expect(initEnvelopeModel({ type: "result", model: ACTUAL })).toBeNull();
		expect(initEnvelopeModel({ type: "system", subtype: "init" })).toBeNull();
		expect(initEnvelopeModel(init(42))).toBeNull();
		expect(initEnvelopeModel(init("  "))).toBeNull();
		expect(initEnvelopeModel(null)).toBeNull();
	});
});

describe("model recording (warren#7)", () => {
	let db: WarrenDb;
	let repos: Repos;
	let runId: string;
	const sandboxRunId = "run_zzzzzzzzzzzz";

	beforeEach(async () => {
		db = await openDatabase({ path: ":memory:" });
		repos = createRepos(db);
		await repos.agents.upsert({ name: "claude-code", renderedJson: {} });
		const project = await repos.projects.create({
			gitUrl: "https://github.com/x/y.git",
			localPath: "/data/projects/x/y",
			defaultBranch: "main",
		});
		const run = await repos.runs.create({
			agentName: "claude-code",
			projectId: project.id,
			prompt: "p",
			renderedAgentJson: {},
			trigger: "manual",
			sandboxId: "bur_aaaaaaaaaaaa",
			sandboxRunId,
			model: DECLARED,
		});
		runId = run.id;
	});

	afterEach(async () => {
		await db.close();
	});

	const modelOf = async () => (await repos.runs.require(runId)).model;

	test("a differing init model overwrites runs.model", async () => {
		await recordObservedModel(repos, runId, init(ACTUAL));
		expect(await modelOf()).toBe(ACTUAL);
	});

	test("an equal, missing or non-string init model writes nothing", async () => {
		const writes: string[] = [];
		const spy = {
			runs: Object.assign(Object.create(repos.runs), {
				setModel: async (_id: string, model: string) => {
					writes.push(model);
				},
			}),
		};
		await recordObservedModel(spy, runId, init(DECLARED));
		await recordObservedModel(spy, runId, { type: "system", subtype: "init" });
		await recordObservedModel(spy, runId, init(7));
		expect(writes).toEqual([]);
		expect(await modelOf()).toBe(DECLARED);
	});

	test("a failing write logs a warning with the run id and does not throw", async () => {
		const warns: object[] = [];
		const failing = {
			runs: Object.assign(Object.create(repos.runs), {
				setModel: async () => {
					throw new Error("db locked");
				},
			}),
		};
		await recordObservedModel(failing, runId, init(ACTUAL), {
			warn: (obj) => warns.push(obj),
		});
		expect(warns).toEqual([expect.objectContaining({ runId, observedModel: ACTUAL })]);
	});

	test("the bridge records the actual model and keeps cost_usd the CLI's own number", async () => {
		const result = await bridgeRunStream({
			runId,
			sandboxRunId,
			repos,
			broker: new RunEventBroker(),
			sandboxId: "bur_aaaaaaaaaaaa",
			runtimeProvider: makeProvider(),
			source: source([
				evt(sandboxRunId, 1, { kind: "state_change", stream: "system", payload: init(ACTUAL) }),
				evt(sandboxRunId, 2, { kind: "text", payload: { text: "working" } }),
				claudeResult(sandboxRunId, 3, { inputTokens: 10, outputTokens: 5, totalCostUsd: 0.4321 }),
			]),
		});
		expect(result.terminalDetected).toEqual({ outcome: "succeeded" });
		const run = await repos.runs.require(runId);
		expect(run.model).toBe(ACTUAL);
		expect(run.costUsd).toBe(0.4321);
	});

	test("the bridge keeps processing events after a failed model write", async () => {
		const warns: object[] = [];
		const failingRepos = Object.assign(Object.create(repos) as Repos, {
			runs: Object.assign(Object.create(repos.runs), {
				setModel: async () => {
					throw new Error("db locked");
				},
			}),
		});
		const result = await bridgeRunStream({
			runId,
			sandboxRunId,
			repos: failingRepos,
			broker: new RunEventBroker(),
			sandboxId: "bur_aaaaaaaaaaaa",
			runtimeProvider: makeProvider(),
			logger: { warn: (obj) => warns.push(obj) },
			source: source([
				evt(sandboxRunId, 1, { kind: "state_change", stream: "system", payload: init(ACTUAL) }),
				claudeResult(sandboxRunId, 2, { inputTokens: 1, outputTokens: 1, totalCostUsd: 0.01 }),
			]),
		});
		expect(result.terminalDetected).toEqual({ outcome: "succeeded" });
		expect(warns).toContainEqual(expect.objectContaining({ runId, observedModel: ACTUAL }));
		expect((await repos.events.listByRun(runId)).map((e) => e.sandboxEventSeq)).toEqual([1, 2]);
		expect(await modelOf()).toBe(DECLARED);
	});
});
