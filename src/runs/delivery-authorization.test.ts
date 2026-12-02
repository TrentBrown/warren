import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { NotFoundError, StateTransitionError, ValidationError } from "../core/errors.ts";
import { openDatabase, type WarrenDb } from "../db/client.ts";
import { createRepos, type Repos } from "../db/repos/index.ts";
import {
	authorizeDelivery,
	DELIVERY_AUTHORIZATION_REVOKED_EVENT,
	DELIVERY_AUTHORIZED_EVENT,
	parseDeliveryAuthorizationBody,
	revokeDeliveryAuthorization,
} from "./delivery-authorization.ts";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA256 = "c".repeat(64);
const BRANCH = "warren/run_topic";

describe("parseDeliveryAuthorizationBody", () => {
	test("accepts a minimal body and defaults openPr to false", () => {
		expect(parseDeliveryAuthorizationBody({ commit: SHA_A, branch: BRANCH })).toEqual({
			commit: SHA_A,
			branch: BRANCH,
			openPr: false,
		});
	});

	test("accepts a SHA-256 commit, openPr true and both expectedRemoteSha forms", () => {
		expect(
			parseDeliveryAuthorizationBody({
				commit: SHA256,
				branch: BRANCH,
				openPr: true,
				expectedRemoteSha: null,
			}),
		).toEqual({ commit: SHA256, branch: BRANCH, openPr: true, expectedRemoteSha: null });
		expect(
			parseDeliveryAuthorizationBody({ commit: SHA_A, branch: BRANCH, expectedRemoteSha: SHA_B })
				.expectedRemoteSha,
		).toBe(SHA_B);
	});

	test("refuses unknown keys, abbreviated or uppercase SHAs and wrong types", () => {
		const bad: unknown[] = [
			null,
			[],
			"x",
			{ commit: SHA_A, branch: BRANCH, extra: 1 },
			{ commit: "abc1234", branch: BRANCH },
			{ commit: SHA_A.toUpperCase(), branch: BRANCH },
			{ commit: SHA_A, branch: "" },
			{ commit: SHA_A },
			{ commit: SHA_A, branch: BRANCH, openPr: "yes" },
			{ commit: SHA_A, branch: BRANCH, expectedRemoteSha: "deadbeef" },
		];
		for (const body of bad) {
			expect(() => parseDeliveryAuthorizationBody(body)).toThrow(ValidationError);
		}
	});
});

describe("authorizeDelivery / revokeDeliveryAuthorization", () => {
	let db: WarrenDb;
	let repos: Repos;
	let projectId: string;
	let clock: number;
	const now = () => new Date(1_700_000_000_000 + clock++ * 1000);

	beforeEach(async () => {
		clock = 0;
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

	async function createRun(
		opts: { mode?: "standard" | "governed"; running?: boolean; branch?: string | null } = {},
	): Promise<string> {
		const run = await repos.runs.create({
			agentName: "claude-code",
			projectId,
			prompt: "p",
			renderedAgentJson: {},
			trigger: "manual",
			deliveryMode: opts.mode ?? "governed",
		});
		if (opts.branch !== null) await repos.runs.setBranch(run.id, opts.branch ?? BRANCH);
		if (opts.running !== false) await repos.runs.markRunning(run.id);
		return run.id;
	}

	async function eventsOf(runId: string, kind: string) {
		return (await repos.events.listByRun(runId)).filter((e) => e.kind === kind);
	}

	const body = (extra: Record<string, unknown> = {}) => ({
		commit: SHA_A,
		branch: BRANCH,
		...extra,
	});

	test("stores the exact authorization and appends one delivery.authorized event", async () => {
		const runId = await createRun();
		const res = await authorizeDelivery({ runId, repos, now, body: body({ openPr: true }) });
		expect(res.replayed).toBe(false);
		expect(res.authorization).toEqual({
			commit: SHA_A,
			branch: BRANCH,
			openPr: true,
			authorizedAt: new Date(1_700_000_000_000).toISOString(),
		});
		expect((await repos.runs.require(runId)).deliveryAuthorization).toEqual(res.authorization);
		const events = await eventsOf(runId, DELIVERY_AUTHORIZED_EVENT);
		expect(events).toHaveLength(1);
		expect(events[0]?.payloadJson).toEqual({ authorization: res.authorization, replaces: null });
	});

	test("an identical repeat replays without a new event", async () => {
		const runId = await createRun();
		const first = await authorizeDelivery({ runId, repos, now, body: body() });
		const second = await authorizeDelivery({ runId, repos, now, body: body() });
		expect(second.replayed).toBe(true);
		expect(second.authorization).toEqual(first.authorization);
		expect(await eventsOf(runId, DELIVERY_AUTHORIZED_EVENT)).toHaveLength(1);
	});

	test("a different authorization replaces the stored one and records it", async () => {
		const runId = await createRun();
		const first = await authorizeDelivery({ runId, repos, now, body: body() });
		const second = await authorizeDelivery({
			runId,
			repos,
			now,
			body: body({ commit: SHA_B, expectedRemoteSha: null }),
		});
		expect(second.replayed).toBe(false);
		expect((await repos.runs.require(runId)).deliveryAuthorization?.commit).toBe(SHA_B);
		const events = await eventsOf(runId, DELIVERY_AUTHORIZED_EVENT);
		expect(events).toHaveLength(2);
		expect(events[1]?.payloadJson).toMatchObject({ replaces: first.authorization });
	});

	test("revoke clears the authorization and appends a revoked event", async () => {
		const runId = await createRun();
		const { authorization } = await authorizeDelivery({ runId, repos, now, body: body() });
		const res = await revokeDeliveryAuthorization({ runId, repos, now });
		expect(res.revoked).toBe(true);
		expect((await repos.runs.require(runId)).deliveryAuthorization).toBeNull();
		const events = await eventsOf(runId, DELIVERY_AUTHORIZATION_REVOKED_EVENT);
		expect(events).toHaveLength(1);
		expect(events[0]?.payloadJson).toEqual({ revoked: authorization });
	});

	test("revoke with nothing stored reports revoked:false and appends nothing", async () => {
		const runId = await createRun();
		const res = await revokeDeliveryAuthorization({ runId, repos, now });
		expect(res.revoked).toBe(false);
		expect(await eventsOf(runId, DELIVERY_AUTHORIZATION_REVOKED_EVENT)).toHaveLength(0);
	});

	test("an unknown run is NotFoundError", async () => {
		await expect(
			authorizeDelivery({ runId: "run_missing", repos, now, body: body() }),
		).rejects.toBeInstanceOf(NotFoundError);
		await expect(
			revokeDeliveryAuthorization({ runId: "run_missing", repos, now }),
		).rejects.toBeInstanceOf(NotFoundError);
	});

	test("a standard run is refused with 409", async () => {
		const runId = await createRun({ mode: "standard" });
		await expect(authorizeDelivery({ runId, repos, now, body: body() })).rejects.toBeInstanceOf(
			StateTransitionError,
		);
		expect((await repos.runs.require(runId)).deliveryAuthorization).toBeNull();
	});

	test("a terminal run is refused with 409", async () => {
		const runId = await createRun();
		await repos.runs.finalize(runId, "succeeded");
		await expect(authorizeDelivery({ runId, repos, now, body: body() })).rejects.toBeInstanceOf(
			StateTransitionError,
		);
		await expect(revokeDeliveryAuthorization({ runId, repos, now })).rejects.toBeInstanceOf(
			StateTransitionError,
		);
	});

	test("a run whose agent ended is refused with 409", async () => {
		const runId = await createRun();
		await repos.runs.markAgentEnded(runId);
		await expect(authorizeDelivery({ runId, repos, now, body: body() })).rejects.toBeInstanceOf(
			StateTransitionError,
		);
		expect((await repos.runs.require(runId)).deliveryAuthorization).toBeNull();
	});

	test("a cancel request blocks authorization with 409", async () => {
		const runId = await createRun();
		await repos.events.append({
			runId,
			sandboxEventSeq: 1,
			ts: now().toISOString(),
			kind: "cancel.requested",
			stream: "system",
			payload: {},
		});
		await expect(authorizeDelivery({ runId, repos, now, body: body() })).rejects.toBeInstanceOf(
			StateTransitionError,
		);
	});

	test("a branch that differs from the run's pinned branch is a ValidationError", async () => {
		const runId = await createRun();
		await expect(
			authorizeDelivery({ runId, repos, now, body: body({ branch: "other/branch" }) }),
		).rejects.toBeInstanceOf(ValidationError);
		const unpinned = await createRun({ branch: null });
		await expect(
			authorizeDelivery({ runId: unpinned, repos, now, body: body() }),
		).rejects.toBeInstanceOf(ValidationError);
	});

	test("a queued governed run can be authorized before the agent starts", async () => {
		const runId = await createRun({ running: false });
		const res = await authorizeDelivery({ runId, repos, now, body: body() });
		expect(res.replayed).toBe(false);
	});
});
