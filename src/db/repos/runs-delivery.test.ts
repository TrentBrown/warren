import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openDatabase, type WarrenDb } from "../client.ts";
import type { RunDeliveryAuthorization, RunDeliveryResult } from "../schema.ts";
import { createRepos, type Repos } from "./index.ts";
import { initialDeliveryColumns } from "./runs-delivery.ts";

const AUTH: RunDeliveryAuthorization = {
	commit: "a".repeat(40),
	branch: "warren/run_x",
	openPr: false,
	authorizedAt: "2026-12-02T00:00:00.000Z",
};

describe("runs-delivery repo", () => {
	let db: WarrenDb;
	let repos: Repos;
	let projectId: string;

	beforeEach(async () => {
		db = await openDatabase({ path: ":memory:" });
		repos = createRepos(db);
		const project = await repos.projects.create({
			gitUrl: "https://github.com/x/y.git",
			localPath: "/data/projects/x/y",
			defaultBranch: "main",
		});
		projectId = project.id;
	});

	afterEach(async () => {
		await db.close();
	});

	async function create(mode?: "standard" | "governed") {
		return repos.runs.create({
			agentName: "a",
			projectId,
			prompt: "p",
			renderedAgentJson: {},
			trigger: "manual",
			...(mode !== undefined ? { deliveryMode: mode } : {}),
		});
	}

	test("initialDeliveryColumns defaults to standard with nothing stored", () => {
		expect(initialDeliveryColumns(undefined)).toEqual({
			deliveryMode: "standard",
			deliveryAuthorization: null,
			deliveryResult: null,
		});
		expect(initialDeliveryColumns("governed").deliveryMode).toBe("governed");
	});

	test("a new run defaults to standard delivery", async () => {
		const run = await create();
		expect(run.deliveryMode).toBe("standard");
		expect((await repos.runs.require(run.id)).deliveryMode).toBe("standard");
	});

	test("the guarded write stores on a live governed run and clears with null", async () => {
		const run = await create("governed");
		const stored = await repos.runs.setDeliveryAuthorization(run.id, AUTH);
		expect(stored?.deliveryAuthorization).toEqual(AUTH);
		expect((await repos.runs.require(run.id)).deliveryAuthorization).toEqual(AUTH);
		const cleared = await repos.runs.setDeliveryAuthorization(run.id, null);
		expect(cleared?.deliveryAuthorization).toBeNull();
	});

	test("the guard refuses a standard run, an ended agent and a terminal run", async () => {
		const standard = await create("standard");
		expect(await repos.runs.setDeliveryAuthorization(standard.id, AUTH)).toBeNull();

		const ended = await create("governed");
		await repos.runs.markRunning(ended.id);
		await repos.runs.markAgentEnded(ended.id);
		expect(await repos.runs.setDeliveryAuthorization(ended.id, AUTH)).toBeNull();
		expect((await repos.runs.require(ended.id)).deliveryAuthorization).toBeNull();

		const terminal = await create("governed");
		await repos.runs.markRunning(terminal.id);
		await repos.runs.finalize(terminal.id, "failed");
		expect(await repos.runs.setDeliveryAuthorization(terminal.id, AUTH)).toBeNull();
	});

	test("setDeliveryResult persists the evidence verbatim", async () => {
		const run = await create("governed");
		const result: RunDeliveryResult = {
			outcome: "withheld",
			reason: "no_authorization",
			commit: null,
			branch: "warren/run_x",
			tree: null,
			headAtFinalize: "b".repeat(40),
			headMatchesCommit: false,
			at: "2026-12-02T00:00:00.000Z",
		};
		await repos.runs.setDeliveryResult(run.id, result);
		expect((await repos.runs.require(run.id)).deliveryResult).toEqual(result);
	});
});
