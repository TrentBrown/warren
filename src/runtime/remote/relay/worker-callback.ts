import { z } from "zod";
import { parseFinalizeResultEnvelope } from "../../k8s/finalize-wire.ts";
import type { RemoteWorker } from "../controller.ts";
import { inputJson } from "../profile.ts";
import { type channel, exchange } from "./channel.ts";

type Receiver = Pick<RemoteWorker, "id" | "callback">;
export function runBearer(id: string) {
	return z
		.string()
		.refine((v) => v.startsWith(`wrs1.${id}.`) && /^wrs1\.[^.]+\.[0-9a-f]{64}$/.test(v));
}
function message(id: string, input: unknown) {
	const token = runBearer(id);
	const request = z
		.discriminatedUnion("route", [
			z.strictObject({ route: z.literal("inbox"), token }),
			z.strictObject({ route: z.literal("finalize-intent"), token, exit: z.int().min(0).max(255) }),
			z.strictObject({ route: z.literal("finalize-result"), token, body: z.unknown() }),
		])
		.parse(input);
	if (request.route === "finalize-result") {
		if (Buffer.byteLength(JSON.stringify(request.body)) > 32768) throw new Error("Invalid result");
		parseFinalizeResultEnvelope(request.body);
	}
	return request;
}
export function receiveCallback(worker: Receiver, input: unknown) {
	const request = message(worker.id, input);
	return worker.callback(
		request.token,
		request.route,
		"exit" in request ? request.exit : undefined,
		"body" in request ? request.body : undefined,
	);
}
export function workerProxy(id: string, c: ReturnType<typeof channel>, expiresAt: number) {
	return callbacks(
		{
			id,
			async callback(token, route, exit, body) {
				if (Date.now() >= expiresAt) throw new Error("Expired worker link");
				const data = message(id, {
					token,
					route,
					...(exit !== undefined ? { exit } : {}),
					...(body !== undefined ? { body } : {}),
				});
				const result = await exchange(c, data);
				if (Date.now() >= expiresAt) throw new Error("Expired worker link");
				return result;
			},
		},
		true,
	);
}
// This listener has no route table, operator auth, CORS, cookies or UI fallback.
export function callbacks(
	worker: {
		id: string;
		callback: (token: string, route: string, exit?: number, body?: unknown) => Promise<unknown>;
	},
	strict = false,
) {
	return async (request: Request) => {
		const denied = () => Response.json({ error: "Worker callback refused" }, { status: 403 });
		try {
			const url = new URL(request.url);
			const prefix = `/runs/${worker.id}/`;
			const auth = request.headers.get("authorization");
			if (!auth?.startsWith("Bearer ") || !url.pathname.startsWith(prefix)) return denied();
			const token = auth.slice(7);
			const route = url.pathname.slice(prefix.length);
			if (request.method === "GET" && route === "inbox" && !url.search)
				return Response.json(await worker.callback(token, route));
			if (
				request.method === "GET" &&
				route === "finalize-intent" &&
				/^\?agent_exit=\d{1,3}$/.test(url.search)
			) {
				const exit = Number(url.searchParams.get("agent_exit"));
				return Response.json(await worker.callback(token, route, exit));
			}
			if (
				request.method === "POST" &&
				route === "finalize-result" &&
				!url.search &&
				request.headers.get("content-type") === "application/json"
			) {
				return Response.json(
					await worker.callback(token, route, undefined, await readBody(request, strict)),
				);
			}
			return denied();
		} catch {
			return denied();
		}
	};
}

async function readBody(request: Request, strict: boolean) {
	return strict ? inputJson(await request.text()) : request.json();
}
