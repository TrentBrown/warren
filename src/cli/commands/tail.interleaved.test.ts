/**
 * `warren tail` against a real Warren server (warren#26).
 *
 * The server runs in-process on an in-memory SQLite database. Events are
 * stored by two authors at once — the bridge (sandbox rows carrying the
 * sandbox's own seq) and Warren writers (steer and stamp rows) — through the
 * real `EventsRepo`. The CLI reads them over HTTP through the SDK, then
 * resumes from every cursor it printed: each resume must emit exactly the
 * events after that point, with no loss and no repeat. A second batch stored
 * after the first read (more than the old 16-event window) must arrive in
 * full from the last cursor.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { WarrenClient } from "../../client/client.ts";
import type { RunEvent } from "../../client/index.ts";
import { openDatabase, type WarrenDb } from "../../db/client.ts";
import { createRepos, type Repos } from "../../db/repos/index.ts";
import { FakeForge } from "../../forge/fake/fake-forge.ts";
import { RunEventBroker } from "../../runs/index.ts";
import { FakeProvider } from "../../runtime/fake/fake-provider.ts";
import { NO_AUTH } from "../../server/auth.ts";
import { createBridgeRegistry } from "../../server/bridges.ts";
import { startServer } from "../../server/server.ts";
import type { ServeHandle } from "../../server/types.ts";
import type { CliContext } from "../output.ts";
import { runTail } from "./tail.ts";

const silentLogger = { info() {}, warn() {}, error() {}, debug() {} };

let db: WarrenDb;
let repos: Repos;
let server: ServeHandle;
let client: WarrenClient;
let runId: string;

beforeEach(async () => {
	db = await openDatabase({ path: ":memory:" });
	repos = createRepos(db);
	const broker = new RunEventBroker();
	const provider = new FakeProvider();
	server = startServer(
		{
			repos,
			db,
			runtimeProvider: provider,
			forge: new FakeForge(),
			broker,
			bridges: createBridgeRegistry({
				repos,
				broker,
				runtimeProvider: provider,
				bridge: async () => ({ written: 0, skipped: 0, errored: false }),
			}),
			projectsConfig: { root: "/tmp/projects", gitBinary: "git" },
			logger: silentLogger,
			uiDistDir: null,
			spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
		},
		{
			transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
			auth: NO_AUTH,
			logger: silentLogger,
		},
	);
	client = new WarrenClient({ config: { baseUrl: server.url } });
	await repos.agents.upsert({ name: "refactor-bot", renderedJson: {} });
	const project = await repos.projects.create({
		gitUrl: "https://github.com/x/y.git",
		localPath: "/data/projects/x/y",
		defaultBranch: "main",
	});
	runId = (
		await repos.runs.create({
			agentName: "refactor-bot",
			projectId: project.id,
			renderedAgentJson: {},
			prompt: "x",
			trigger: "manual",
		})
	).id;
});

afterEach(async () => {
	await server.stop();
	await db.close();
});

/** Store `sandbox` bridge rows and `warren` notices concurrently, interleaved. */
async function storeInterleaved(sandboxFrom: number, sandbox: number, warren: number) {
	const bridge = (async () => {
		for (let i = 0; i < sandbox; i += 1) {
			await repos.events.append({
				runId,
				sourceSeq: sandboxFrom + i,
				origin: "warren",
				ts: new Date().toISOString(),
				kind: "text",
				stream: "stdout",
				payload: { text: `agent line ${sandboxFrom + i}` },
			});
		}
	})();
	const notices = (async () => {
		for (let i = 0; i < warren; i += 1) {
			await repos.events.append({
				runId,
				ts: new Date().toISOString(),
				kind: i % 2 === 0 ? "steer.sent" : "budget.warning",
				stream: "system",
				payload: { note: i },
			});
			await new Promise((r) => setTimeout(r, i % 3));
		}
	})();
	await Promise.all([bridge, notices]);
}

/** Run `warren tail --json --no-follow` and return its event ids, cursors and final cursor. */
async function tail(after?: string): Promise<{ ids: number[]; cursors: string[]; last: string }> {
	const out: string[] = [];
	const context: CliContext = {
		env: {},
		stdio: { stdout: { write: (c) => out.push(c) }, stderr: { write: () => {} } },
		spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
		output: "json",
		command: "tail",
	};
	const res = await runTail(
		context,
		{ client, sleep: async () => {}, pageSize: 7 },
		{ runId, follow: false, ...(after !== undefined ? { after } : {}) },
	);
	expect(res.exitCode).toBe(0);
	const records = out
		.join("")
		.trimEnd()
		.split("\n")
		.filter(Boolean)
		.map((l) => JSON.parse(l) as { type: string; cursor?: string; data: RunEvent });
	const events = records.filter((r) => r.type === "event");
	return {
		ids: events.map((r) => r.data.id),
		cursors: events.map((r) => String(r.cursor)),
		last: String(res.cursor),
	};
}

describe("warren tail against a real server with two authors (warren#26)", () => {
	test("resumes from every printed cursor without loss or duplicates", async () => {
		await storeInterleaved(1, 30, 15);
		const stored = (await repos.events.listByRun(runId)).map((r) => r.id);
		expect(stored).toHaveLength(45);

		const first = await tail();
		expect(first.ids).toEqual(stored);
		const stamped = await repos.events.listByRun(runId);
		expect(first.cursors).toEqual(stamped.map((r) => String(r.sandboxEventSeq)));

		for (const [i, cursor] of first.cursors.entries()) {
			const resumed = await tail(cursor);
			expect(resumed.ids).toEqual(stored.slice(i + 1));
		}

		// More than the old 16-event window lands after the reader stopped.
		await storeInterleaved(31, 25, 20);
		const later = (await repos.events.listByRun(runId)).map((r) => r.id).slice(45);
		expect(later).toHaveLength(45);
		const resumed = await tail(first.last);
		expect(resumed.ids).toEqual(later);
		expect(await tail(resumed.last)).toEqual({ ids: [], cursors: [], last: resumed.last });
	}, 30_000);
});
