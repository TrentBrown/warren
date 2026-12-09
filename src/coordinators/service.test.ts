/**
 * Coordinator identity domain (docs/design/coordinators.md) against a real
 * SQLite store: creation rules, the dispatch check, the worker list and the
 * change cursor.
 */

import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { ValidationError } from "../core/errors.ts";
import { isId } from "../core/ids.ts";
import { COORDINATOR_WORKER_LIMIT } from "../core/wire-coordinator.ts";
import type { SqliteDrizzleDb } from "../db/client.ts";
import { DrizzleAdapter } from "../db/repos/drizzle-adapter.ts";
import { createRepos, type Repos } from "../db/repos/index.ts";
import type { runs } from "../db/schema.ts";
import { withDb } from "../db/testing.ts";
import { decodeCursor, encodeCursor } from "./cursor.ts";
import { CoordinatorWorkerLimitError } from "./errors.ts";
import {
	assertCoordinatorAccepts,
	createCoordinator,
	listCoordinators,
	listCoordinatorWorkers,
	requireCoordinator,
} from "./service.ts";

const PROJECT = "prj_coordsvc00001";

type Db = Awaited<ReturnType<typeof withDb>>["db"];

async function setup(): Promise<{ repos: Repos; db: Db; close: () => Promise<void> }> {
	// The dialect follows WARREN_TEST_DIALECT (hosted ci-postgres runs Postgres).
	const handle = await withDb();
	const repos = createRepos(handle.db);
	await repos.projects.create({
		id: PROJECT,
		gitUrl: "https://github.com/acme/coord.git",
		localPath: "/tmp/coord",
		defaultBranch: "main",
	});
	return { repos, db: handle.db, close: () => handle.close() };
}

function workerDeps(repos: Repos) {
	return {
		coordinators: repos.coordinators,
		events: repos.events,
		questions: repos.questions,
		steers: repos.steers,
	};
}

function tag(repos: Repos, coordinatorId: string | null, at: number) {
	return repos.runs.create({
		agentName: "claude-code",
		projectId: PROJECT,
		prompt: "p",
		renderedAgentJson: {},
		trigger: "cli",
		coordinatorId,
		now: new Date(at),
	});
}

/** A direct column write: the cursor must notice a change from any write path. */
async function patchRun(db: Db, id: string, set: Partial<typeof runs.$inferInsert>) {
	const adapter = DrizzleAdapter.for(db);
	const t = adapter.schema.runs;
	const drizzle = adapter.drizzle as SqliteDrizzleDb;
	await adapter.runWrite(drizzle.update(t).set(set).where(eq(t.id, id)));
}

describe("createCoordinator", () => {
	test("mints a crd_ ID with no body, an empty body and a 200-character label", async () => {
		const { repos, close } = await setup();
		try {
			const deps = workerDeps(repos);
			const a = await createCoordinator(deps, null, "operator");
			const b = await createCoordinator(deps, {}, "operator");
			const c = await createCoordinator(deps, { label: "x".repeat(200) }, "operator");
			for (const view of [a, b, c]) {
				expect(isId("coordinator", view.id)).toBe(true);
				expect(view.createdBy).toBe("operator");
			}
			expect(a.label).toBeNull();
			expect(c.label).toBe("x".repeat(200));
			expect(await requireCoordinator(deps, c.id)).toEqual(c);
		} finally {
			await close();
		}
	});

	test("refuses a blank, 201-character, non-string label or an unknown field", async () => {
		const { repos, close } = await setup();
		try {
			const deps = workerDeps(repos);
			for (const body of [
				{ label: "" },
				{ label: "  " },
				{ label: "x".repeat(201) },
				{ label: 7 },
				{ label: null },
				{ lable: "typo" },
			]) {
				await expect(createCoordinator(deps, body, "operator")).rejects.toBeInstanceOf(
					ValidationError,
				);
			}
			expect(await repos.coordinators.list(10)).toEqual([]);
		} finally {
			await close();
		}
	});
});

describe("listCoordinators", () => {
	test("defaults to 50, honors limit, and refuses 0, 501 and non-integers", async () => {
		const { repos, close } = await setup();
		try {
			const deps = workerDeps(repos);
			for (let i = 0; i < 51; i++) {
				await createCoordinator(
					{ ...deps, now: () => new Date(Date.UTC(2026, 11, 7, 0, 0, i)) },
					null,
					"operator",
				);
			}
			const all = await listCoordinators(deps, new URLSearchParams());
			expect(all).toHaveLength(50);
			expect((all[0]?.createdAt ?? "") > (all[1]?.createdAt ?? "")).toBe(true);
			expect(await listCoordinators(deps, new URLSearchParams("limit=2"))).toHaveLength(2);
			for (const bad of ["0", "501", "1.5", "x", "01"]) {
				await expect(
					listCoordinators(deps, new URLSearchParams(`limit=${bad}`)),
				).rejects.toBeInstanceOf(ValidationError);
			}
		} finally {
			await close();
		}
	});
});

describe("assertCoordinatorAccepts", () => {
	test("passes through an absent ID, accepts a known one, refuses null, malformed, unknown and full", async () => {
		const { repos, close } = await setup();
		try {
			const deps = workerDeps(repos);
			const { id } = await createCoordinator(deps, null, "operator");
			expect(await assertCoordinatorAccepts(deps, undefined)).toBeUndefined();
			await expect(assertCoordinatorAccepts(deps, null)).rejects.toBeInstanceOf(ValidationError);
			expect(await assertCoordinatorAccepts(deps, id)).toBe(id);
			await expect(assertCoordinatorAccepts(deps, "crd_bad")).rejects.toBeInstanceOf(
				ValidationError,
			);
			await expect(assertCoordinatorAccepts(deps, 42)).rejects.toBeInstanceOf(ValidationError);
			await expect(assertCoordinatorAccepts(deps, "crd_000000000000")).rejects.toMatchObject({
				code: "not_found",
			});
			for (let i = 0; i < COORDINATOR_WORKER_LIMIT; i++) await tag(repos, id, i);
			await expect(assertCoordinatorAccepts(deps, id)).rejects.toBeInstanceOf(
				CoordinatorWorkerLimitError,
			);
		} finally {
			await close();
		}
	});
});

describe("listCoordinatorWorkers", () => {
	test("lists only this coordinator's workers, oldest first, with a cursor", async () => {
		const { repos, close } = await setup();
		try {
			const deps = workerDeps(repos);
			const a = await createCoordinator(deps, null, "operator");
			const b = await createCoordinator(deps, null, "operator");
			const w2 = await tag(repos, a.id, 2_000);
			const w1 = await tag(repos, a.id, 1_000);
			await tag(repos, b.id, 1_500);
			await tag(repos, null, 1_200);
			const w3 = await tag(repos, a.id, 3_000);
			const body = await listCoordinatorWorkers(deps, a.id, null);
			expect(body.coordinatorId).toBe(a.id);
			expect(body.total).toBe(3);
			expect(body.runs.map((r) => r.id)).toEqual([w1.id, w2.id, w3.id]);
			expect(body.cursor.startsWith("c1.")).toBe(true);
			await expect(listCoordinatorWorkers(deps, "crd_000000000000", null)).rejects.toMatchObject({
				code: "not_found",
			});
		} finally {
			await close();
		}
	});

	test("an empty coordinator returns no runs and a cursor that lists nothing", async () => {
		const { repos, close } = await setup();
		try {
			const deps = workerDeps(repos);
			const { id } = await createCoordinator(deps, null, "operator");
			const body = await listCoordinatorWorkers(deps, id, null);
			expect(body).toEqual({
				coordinatorId: id,
				runs: [],
				total: 0,
				needsAttention: 0,
				cursor: "c1.",
			});
			expect((await listCoordinatorWorkers(deps, id, body.cursor)).runs).toEqual([]);
		} finally {
			await close();
		}
	});

	const FIELD_CHANGES: [string, Partial<typeof runs.$inferInsert>][] = [
		["state", { state: "running" }],
		["failureReason", { failureReason: "agent_died" }],
		["prUrl", { prUrl: "https://github.com/acme/coord/pull/1" }],
		["prState", { prState: "merged" }],
		["endedAt", { endedAt: "2026-12-07T12:00:00.000Z" }],
	];
	for (const [field, set] of FIELD_CHANGES) {
		test(`a change to ${field} alone lists exactly that worker`, async () => {
			const { repos, db, close } = await setup();
			try {
				const deps = workerDeps(repos);
				const { id } = await createCoordinator(deps, null, "operator");
				const changed = await tag(repos, id, 1_000);
				await tag(repos, id, 2_000);
				const { cursor } = await listCoordinatorWorkers(deps, id, null);
				expect((await listCoordinatorWorkers(deps, id, cursor)).runs).toEqual([]);
				await patchRun(db, changed.id, set);
				const next = await listCoordinatorWorkers(deps, id, cursor);
				expect(next.runs.map((r) => r.id)).toEqual([changed.id]);
				expect(next.total).toBe(2);
				expect((await listCoordinatorWorkers(deps, id, next.cursor)).runs).toEqual([]);
			} finally {
				await close();
			}
		});
	}

	test("a state change plus a new worker lists both; a cost-only change lists none", async () => {
		const { repos, db, close } = await setup();
		try {
			const deps = workerDeps(repos);
			const { id } = await createCoordinator(deps, null, "operator");
			const first = await tag(repos, id, 1_000);
			const quiet = await tag(repos, id, 2_000);
			const { cursor } = await listCoordinatorWorkers(deps, id, null);
			await patchRun(db, quiet.id, { costUsd: 1.25, tokensInput: 900 });
			expect((await listCoordinatorWorkers(deps, id, cursor)).runs).toEqual([]);
			await patchRun(db, first.id, { state: "running" });
			const added = await tag(repos, id, 3_000);
			const next = await listCoordinatorWorkers(deps, id, cursor);
			expect(next.runs.map((r) => r.id)).toEqual([first.id, added.id]);
		} finally {
			await close();
		}
	});

	test("another coordinator's cursor lists every worker", async () => {
		const { repos, close } = await setup();
		try {
			const deps = workerDeps(repos);
			const a = await createCoordinator(deps, null, "operator");
			const b = await createCoordinator(deps, null, "operator");
			await tag(repos, a.id, 1_000);
			await tag(repos, a.id, 2_000);
			await tag(repos, b.id, 1_500);
			const foreign = (await listCoordinatorWorkers(deps, b.id, null)).cursor;
			expect((await listCoordinatorWorkers(deps, a.id, foreign)).runs).toHaveLength(2);
		} finally {
			await close();
		}
	});

	test("refuses a cursor with no prefix, bad base64url or a 7-byte payload", async () => {
		const { repos, close } = await setup();
		try {
			const deps = workerDeps(repos);
			const { id } = await createCoordinator(deps, null, "operator");
			const sevenBytes = `c1.${Buffer.alloc(7).toString("base64url")}`;
			for (const bad of ["AAAAAAAAAAA", "c1.***", "c1.x", sevenBytes]) {
				await expect(listCoordinatorWorkers(deps, id, bad)).rejects.toBeInstanceOf(ValidationError);
			}
		} finally {
			await close();
		}
	});
});

describe("cursor encoding", () => {
	test("round-trips a fingerprint set regardless of order", () => {
		const set = ["0011223344556677", "8899aabbccddeeff"];
		const cursor = encodeCursor([...set].reverse());
		expect(cursor).toBe(encodeCursor(set));
		expect([...decodeCursor(cursor)].sort()).toEqual(set);
		expect(encodeCursor([])).toBe("c1.");
		expect(decodeCursor("c1.").size).toBe(0);
	});
});
