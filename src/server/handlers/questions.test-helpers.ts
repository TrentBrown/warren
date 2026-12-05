/**
 * Shared fixtures for the questions-inbox handler suites
 * (docs/design/questions-inbox.md): a real `:memory:` SQLite server on an
 * ephemeral port, JSON request helpers, and a GateReeve-shaped create body.
 */

import type { QuestionView } from "../../core/wire.ts";
import { openDatabase, type WarrenDb } from "../../db/client.ts";
import { createRepos, type Repos } from "../../db/repos/index.ts";
import { NO_AUTH } from "../auth.ts";
import { startServer } from "../server.ts";
import type { AuthProvider, ServeHandle } from "../types.ts";
import { depsFor, silentLogger, tcpUrl } from "./runs.analytics.test-helpers.ts";

/** Every field AC8 requires on a question body, sorted. */
export const AC8_FIELDS = [
	"id",
	"projectId",
	"runId",
	"externalKey",
	"title",
	"body",
	"options",
	"recommendedOptionId",
	"labels",
	"links",
	"state",
	"answer",
	"withdrawal",
	"outcomes",
	"createdAt",
	"updatedAt",
].sort();

export interface QuestionsServer {
	readonly base: string;
	readonly repos: Repos;
	stop(): Promise<void>;
}

export async function startQuestionsServer(auth: AuthProvider = NO_AUTH): Promise<QuestionsServer> {
	const db: WarrenDb = await openDatabase({ path: ":memory:" });
	const repos = createRepos(db);
	// A clock that advances one second per read, so rows created back to back
	// get distinct, ordered timestamps.
	let tick = Date.parse("2026-12-04T10:00:00.000Z");
	const now = (): Date => {
		tick += 1000;
		return new Date(tick);
	};
	const handle: ServeHandle = startServer(
		{ ...depsFor(repos), now },
		{
			transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
			auth,
			logger: silentLogger,
		},
	);
	return {
		base: tcpUrl(handle),
		repos,
		stop: async () => {
			await handle.stop();
			await db.close();
		},
	};
}

export interface JsonReply<T = Record<string, unknown>> {
	readonly status: number;
	readonly body: T;
}

export async function call<T = Record<string, unknown>>(
	base: string,
	path: string,
	init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<JsonReply<T>> {
	const res = await fetch(`${base}${path}`, {
		method: init.method ?? (init.body === undefined ? "GET" : "POST"),
		headers: {
			accept: "application/json",
			...(init.body !== undefined ? { "content-type": "application/json" } : {}),
			...init.headers,
		},
		...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
	});
	const text = await res.text();
	return { status: res.status, body: (text.length > 0 ? JSON.parse(text) : {}) as T };
}

/** A create body shaped like GateReeve's `warrenQuestionRequest`. */
export function createBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		projectId: "prj_fixture000001",
		runId: "run_fixture000001",
		externalKey: "wf-1:park-1",
		title: "The run exhausted its continuation allowance. Extend it?",
		body: "The run parked.\n\n**Blockers**\n- allowance exhausted",
		options: [
			{ id: "extend-allowance", label: "Extend by 2", description: "Adds two continuations" },
			{ id: "direction", label: "Give direction", description: "Guidance", noteRequired: true },
			{ id: "stop", label: "Stop", description: "Cancel the workflow" },
		],
		recommendedOptionId: "extend-allowance",
		labels: [{ id: "false-block", label: "This park was a GateReeve false block" }],
		links: [{ label: "Issue", url: "https://github.com/o/r/issues/1" }],
		...overrides,
	};
}

/** Create one question and return it (asserting a fresh 201). */
export async function seedQuestion(
	base: string,
	overrides: Record<string, unknown> = {},
	headers: Record<string, string> = {},
): Promise<QuestionView> {
	const reply = await call<{ question: QuestionView }>(base, "/questions", {
		body: createBody(overrides),
		headers,
	});
	if (reply.status !== 201)
		throw new Error(`seed failed: ${reply.status} ${JSON.stringify(reply.body)}`);
	return reply.body.question;
}
