/**
 * Shared fixture for the steering-authority domain tests
 * (docs/design/steering-authority.md): an in-memory database, one project,
 * a contract-typed fake runtime provider, and helpers to make runs,
 * coordinators and questions and to count every kind of write.
 */

import { generateId } from "../core/ids.ts";
import { openDatabase, type WarrenDb } from "../db/client.ts";
import { createRepos, type Repos } from "../db/repos/index.ts";
import type { EventRow } from "../db/schema.ts";
import { createQuestion } from "../questions/service.ts";
import { type FakeProvider, makeFakeProvider } from "../runtime/fake/fake-provider.ts";
import { type SteerDeps, type SteerResult, sendSteer } from "./service.ts";

export const SENT_AT = "2026-12-08T10:00:00.000Z";

export interface SteerFixture {
	readonly db: WarrenDb;
	readonly repos: Repos;
	readonly projectId: string;
	provider: FakeProvider;
	/** The clock `deps().now` reads; tests move it forward. */
	nowIso: string;
	deps(): SteerDeps;
	run(opts?: {
		coordinatorId?: string;
		workflowId?: string;
		steering?: string;
		state?: "queued" | "running";
		sandbox?: boolean;
	}): Promise<string>;
	coordinator(label?: string): Promise<string>;
	question(runId: string | null, key?: string): Promise<string>;
	steer(runId: string, body: Record<string, unknown>): Promise<SteerResult>;
	/** Every write a refusal must not make, for one run. */
	writes(
		runId: string,
	): Promise<{ steers: number; events: number; questions: number; sends: number }>;
	events(runId: string): Promise<EventRow[]>;
	close(): Promise<void>;
}

export async function openSteerFixture(): Promise<SteerFixture> {
	const db = await openDatabase({ path: ":memory:" });
	const repos = createRepos(db);
	await repos.agents.upsert({ name: "worker", renderedJson: { sections: { system: "x" } } });
	const project = await repos.projects.create({
		gitUrl: "https://github.com/x/y.git",
		localPath: "/data/projects/x/y",
		defaultBranch: "main",
	});
	const fixture: SteerFixture = {
		db,
		repos,
		projectId: project.id,
		provider: makeFakeProvider({}),
		nowIso: SENT_AT,
		deps: () => ({
			repos,
			runtimeProvider: fixture.provider,
			now: () => new Date(fixture.nowIso),
		}),
		async run(opts = {}) {
			const run = await repos.runs.create({
				agentName: "worker",
				projectId: project.id,
				prompt: "p",
				renderedAgentJson:
					opts.steering !== undefined ? { frontmatter: { steering: opts.steering } } : {},
				trigger: "manual",
				...(opts.sandbox === false
					? {}
					: { sandboxId: "bur_aaaaaaaaaaaa", sandboxRunId: "run_zzzzzzzzzzzz" }),
				...(opts.coordinatorId !== undefined ? { coordinatorId: opts.coordinatorId } : {}),
				...(opts.workflowId !== undefined ? { workflowId: opts.workflowId } : {}),
			});
			if (opts.state !== "queued") await repos.runs.markRunning(run.id);
			return run.id;
		},
		async coordinator(label) {
			const row = await repos.coordinators.insert({
				id: generateId("coordinator"),
				label: label ?? null,
				createdAt: SENT_AT,
				createdBy: "operator",
			});
			return row.id;
		},
		async question(runId, key) {
			const { question } = await createQuestion(
				{ questions: repos.questions },
				{
					projectId: project.id,
					...(runId !== null ? { runId } : {}),
					externalKey: key ?? `test:${Math.random()}`,
					title: "Which way?",
					body: "Pick one.",
					options: [{ id: "a", label: "A" }],
					links: [],
				},
			);
			return question.id;
		},
		steer: (runId, body) => sendSteer(fixture.deps(), runId, body, "operator"),
		async writes(runId) {
			return {
				steers: await repos.steers.countByRun(runId),
				events: await repos.events.countByRun(runId),
				questions: (await repos.questions.list({ limit: 500 })).length,
				sends: fixture.provider.calls.filter((c) => c.path.endsWith("/inbox")).length,
			};
		},
		events: (runId) => repos.events.listByRun(runId),
		close: () => db.close(),
	};
	return fixture;
}
