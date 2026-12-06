/**
 * Questions inbox routes (docs/design/questions-inbox.md). A thin HTTP
 * surface over `src/questions/service.ts`, which owns every rule. Reads are
 * `readOperator`, mutations `dispatch` (declared in `./route-table.ts`).
 *
 * Every body is wrapped as `{question}` (list: `{questions}`), the shape
 * GateReeve's questions client reads.
 */

import { parseListFilter } from "../../questions/parse.ts";
import {
	answerQuestion,
	appendQuestionOutcome,
	createQuestion,
	getQuestion,
	listQuestions,
	type QuestionsDeps,
	withdrawQuestion,
} from "../../questions/service.ts";
import { jsonResponse } from "../response.ts";
import type { RouteHandler, ServerDeps } from "../types.ts";
import { readJsonBody, requireParam } from "./index.ts";

function questionsDeps(deps: ServerDeps): QuestionsDeps {
	return { questions: deps.repos.questions, ...(deps.now !== undefined ? { now: deps.now } : {}) };
}

/** `POST /questions` — 201 when created, 200 for a repeat `externalKey`. */
export function createQuestionHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const { question, created } = await createQuestion(
			questionsDeps(deps),
			await readJsonBody(ctx),
		);
		return jsonResponse(created ? 201 : 200, { question });
	};
}

/** `GET /questions?state=&projectId=` — oldest first. */
export function listQuestionsHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const questions = await listQuestions(
			questionsDeps(deps),
			parseListFilter(ctx.url.searchParams),
		);
		return jsonResponse(200, { questions });
	};
}

/** `GET /questions/:id`. */
export function getQuestionHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const question = await getQuestion(questionsDeps(deps), requireParam(ctx, "id"));
		return jsonResponse(200, { question });
	};
}

/** `POST /questions/:id/answer`. */
export function answerQuestionHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const question = await answerQuestion(
			questionsDeps(deps),
			requireParam(ctx, "id"),
			await readJsonBody(ctx),
		);
		return jsonResponse(200, { question });
	};
}

/** `POST /questions/:id/withdraw`. */
export function withdrawQuestionHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const question = await withdrawQuestion(
			questionsDeps(deps),
			requireParam(ctx, "id"),
			await readJsonBody(ctx),
		);
		return jsonResponse(200, { question });
	};
}

/** `POST /questions/:id/outcome` — 201 when appended, 200 for an identical repeat. */
export function appendQuestionOutcomeHandler(deps: ServerDeps): RouteHandler {
	return async (ctx) => {
		const { question, created } = await appendQuestionOutcome(
			questionsDeps(deps),
			requireParam(ctx, "id"),
			await readJsonBody(ctx),
		);
		return jsonResponse(created ? 201 : 200, { question });
	};
}

/** The six builders under short names, for `ROUTE_TABLE`'s one-line entries. */
export const QUESTION_HANDLERS = {
	list: listQuestionsHandler,
	create: createQuestionHandler,
	get: getQuestionHandler,
	answer: answerQuestionHandler,
	withdraw: withdrawQuestionHandler,
	outcome: appendQuestionOutcomeHandler,
} as const;
