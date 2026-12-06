/**
 * Questions-inbox authorization and the console link
 * (docs/design/questions-inbox.md §3; spec AC9, AC10; rubric R6).
 */

import { afterEach, describe, expect, test } from "bun:test";
import { createHmacRunTokenMinter } from "../../runs/spawn/run-token.ts";
import { bearerAuth, publicReadAuth, runScopedAuth } from "../auth.ts";
import { questionPageRedirect } from "./question-page.ts";
import {
	call,
	type QuestionsServer,
	seedQuestion,
	startQuestionsServer,
} from "./questions.test-helpers.ts";
import { API_ROUTE_POLICIES } from "./route-table.ts";

const TOKEN = "tok_questions_operator";
const OPERATOR = { authorization: `Bearer ${TOKEN}` };

let server: QuestionsServer | null = null;

afterEach(async () => {
	await server?.stop();
	server = null;
});

async function boot(kind: "token" | "public"): Promise<QuestionsServer> {
	const operator = bearerAuth(TOKEN);
	const base = kind === "public" ? publicReadAuth(operator) : operator;
	server = await startQuestionsServer(runScopedAuth(base, TOKEN));
	return server;
}

const ROUTES: [string, string, unknown][] = [
	["GET", "/questions", undefined],
	["POST", "/questions", {}],
	["GET", "/questions/qst_000000000000", undefined],
	["POST", "/questions/qst_000000000000/answer", {}],
	["POST", "/questions/qst_000000000000/withdraw", {}],
	["POST", "/questions/qst_000000000000/outcome", {}],
];

describe("questions route policies", () => {
	test("reads are readOperator and mutations are dispatch", () => {
		const policies = API_ROUTE_POLICIES.filter((r) => r.pattern.startsWith("/questions")).map(
			(r) => `${r.method} ${r.pattern} ${r.policy}`,
		);
		expect(policies.sort()).toEqual(
			[
				"GET /questions readOperator",
				"POST /questions dispatch",
				"GET /questions/:id readOperator",
				"POST /questions/:id/answer dispatch",
				"POST /questions/:id/withdraw dispatch",
				"POST /questions/:id/outcome dispatch",
			].sort(),
		);
	});

	test("no token gives 401 on every route", async () => {
		const { base } = await boot("token");
		for (const [method, path, body] of ROUTES) {
			const reply = await call(base, path, { method, ...(body !== undefined ? { body } : {}) });
			expect(`${method} ${path} ${reply.status}`).toBe(`${method} ${path} 401`);
		}
	});

	test("a public spectator gets 403 on every route", async () => {
		const { base } = await boot("public");
		for (const [method, path, body] of ROUTES) {
			const reply = await call(base, path, { method, ...(body !== undefined ? { body } : {}) });
			expect(`${method} ${path} ${reply.status}`).toBe(`${method} ${path} 403`);
		}
	});

	test("a run-scoped callback token gets 403 on every route", async () => {
		const { base } = await boot("token");
		const scoped = createHmacRunTokenMinter(TOKEN).mint("run_aaaaaaaaaaaa");
		for (const [method, path, body] of ROUTES) {
			const reply = await call(base, path, {
				method,
				headers: { authorization: `Bearer ${scoped}` },
				...(body !== undefined ? { body } : {}),
			});
			expect(`${method} ${path} ${reply.status}`).toBe(`${method} ${path} 403`);
		}
	});

	test("the operator token reaches the routes", async () => {
		const { base } = await boot("token");
		const created = await call(base, "/questions", {
			headers: OPERATOR,
			body: {
				projectId: "prj_x",
				externalKey: "k",
				title: "t",
				body: "b",
				options: [{ id: "a", label: "A" }],
				links: [],
			},
		});
		expect(created.status).toBe(201);
		expect((await call(base, "/questions", { headers: OPERATOR })).status).toBe(200);
	});
});

describe("console link redirect", () => {
	async function fetchRaw(base: string, path: string, headers: Record<string, string>) {
		return await fetch(`${base}${path}`, { headers, redirect: "manual" });
	}

	test("a browser navigation gets a data-free 302 to the hash route", async () => {
		const { base } = await boot("token");
		const q = await seedQuestion(base, {}, OPERATOR);
		const navigations: Record<string, string>[] = [
			{ "sec-fetch-mode": "navigate" },
			{ accept: "text/html,application/xhtml+xml" },
		];
		for (const headers of navigations) {
			const res = await fetchRaw(base, `/questions/${q.id}`, headers);
			expect(res.status).toBe(302);
			expect(res.headers.get("location")).toBe(`/#/questions/${q.id}`);
			expect(res.headers.get("x-frame-options")).toBe("DENY");
			expect(await res.text()).toBe("");
		}
	});

	test("a no-bearer request that is not a navigation still gets 401", async () => {
		const { base } = await boot("token");
		const res = await fetchRaw(base, "/questions/qst_000000000000", { accept: "application/json" });
		expect(res.status).toBe(401);
	});

	test("a bearer request to the same path gets the JSON question", async () => {
		const { base } = await boot("token");
		const q = await seedQuestion(base, {}, OPERATOR);
		const res = await fetchRaw(base, `/questions/${q.id}`, {
			...OPERATOR,
			accept: "text/html",
			"sec-fetch-mode": "navigate",
		});
		expect(res.status).toBe(200);
		expect(((await res.json()) as { question: { id: string } }).question.id).toBe(q.id);
	});

	test("only one exact question path redirects", () => {
		const nav = { "sec-fetch-mode": "navigate" };
		const at = (path: string, method = "GET", headers: Record<string, string> = nav) =>
			questionPageRedirect(
				new Request(`http://w${path}`, { method, headers }),
				new URL(`http://w${path}`),
			);
		expect(at("/questions/qst_abc")?.status).toBe(302);
		expect(at("/questions/qst_abc", "HEAD")?.status).toBe(302);
		expect(at("/questions")).toBeNull();
		expect(at("/questions/qst_abc/answer")).toBeNull();
		expect(at("/questions/-bad")).toBeNull();
		expect(at("/questions/qst_abc", "POST")).toBeNull();
		expect(at("/questions/qst_abc", "GET", { accept: "application/json" })).toBeNull();
		expect(at("/questions/qst_abc", "GET", { ...nav, authorization: "Bearer x" })).toBeNull();
	});
});
