import { z } from "zod";
import { PodCreateRefused, type WorkerApi } from "../client.ts";
import { workerPod } from "../pod.ts";
import type { RelayLink } from "../profile.ts";
import { runBearer } from "./callback.ts";
import { type channel, exchange } from "./channel.ts";
import type { RelayGate } from "./evidence.ts";

// The API identity accepts no paths, method names, pod bodies, or selectors.
export function operations(link: RelayLink, api: WorkerApi) {
	const message = z.discriminatedUnion("op", [
		z.strictObject({ op: z.literal("read") }),
		z.strictObject({ op: z.literal("logs") }),
		z.strictObject({ op: z.literal("metrics") }),
		z.strictObject({ op: z.literal("remove"), uid: z.string().regex(/^[a-zA-Z0-9-]{1,128}$/) }),
		z.strictObject({
			op: z.literal("create"),
			token: runBearer(link.contract.runId),
			deadline: z.int(),
		}),
	]);
	return async (input: unknown) => {
		const request = message.parse(input);
		const now = Date.now();
		if (now >= link.expiresAt || (link.access === "read" && request.op !== "read"))
			throw new Error("Operation unavailable");
		switch (request.op) {
			case "read":
				return api.read();
			case "logs":
				return api.logs().catch(() => null);
			case "metrics":
				return api.metrics().catch(() => null);
			case "remove":
				await api.remove(request.uid);
				return { removed: true };
			case "create":
				return create(link, api, request, now);
		}
	};
}

export class SubmissionWithheld extends Error {}

export function isolatedApi(
	c: ReturnType<typeof channel>,
	gate: Pick<RelayGate, "deadline" | "lost" | "requireRecovery">,
): WorkerApi {
	async function call(input: { op: string; uid?: string; token?: string | undefined }) {
		let prepared = false;
		let checking = false;
		try {
			return await exchange(c, () => {
				checking = true;
				if (input.op !== "create") gate.requireRecovery();
				const request = input.op === "create" ? { ...input, deadline: gate.deadline() } : input;
				checking = false;
				prepared = true;
				return request;
			});
		} catch (error) {
			// A local policy refusal says nothing about the authenticated channel.
			if (!checking) gate.lost();
			if (!prepared && input.op === "create") throw new SubmissionWithheld();
			throw error;
		}
	}
	const pod = z
		.object({
			apiVersion: z.literal("v1"),
			kind: z.literal("Pod"),
			metadata: z.object({ uid: z.string() }).passthrough(),
			spec: z.object({ containers: z.array(z.looseObject({ name: z.string() })) }).passthrough(),
		})
		.passthrough();
	return {
		async create(body) {
			const token = body.spec?.containers[0]?.env?.find(
				(e) => e.name === "WARREN_API_TOKEN",
			)?.value;
			const response = await call({ op: "create", token });
			const refusal = z
				.strictObject({ refusal: z.enum(["Forbidden", "Invalid"]) })
				.safeParse(response);
			if (refusal.success) throw new PodCreateRefused(refusal.data.refusal);
			return z.strictObject({ pod }).parse(response).pod as NonNullable<
				Awaited<ReturnType<WorkerApi["read"]>>
			>;
		},
		async read() {
			return pod.nullable().parse(await call({ op: "read" })) as Awaited<
				ReturnType<WorkerApi["read"]>
			>;
		},
		async remove(uid) {
			z.strictObject({ removed: z.literal(true) }).parse(await call({ op: "remove", uid }));
		},
		async logs() {
			return z.string().parse(await call({ op: "logs" }));
		},
		metrics: () => call({ op: "metrics" }),
	};
}

async function create(
	link: RelayLink,
	api: WorkerApi,
	request: { deadline: number; token: string },
	now: number,
) {
	if (now >= request.deadline || request.deadline > now + 300000) throw new Error("Grant expired");
	try {
		return { pod: await api.create(workerPod(link.contract, request.token)) };
	} catch (error) {
		if (error instanceof PodCreateRefused) return { refusal: error.reason };
		throw error;
	}
}
