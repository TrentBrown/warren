import { z } from "zod";
import { DIRECT_DISPATCH_GRANT_MS } from "../../../core/wire.ts";
import { PodCreateRefused, type WorkerApi, WorkerApiResponseError } from "../client.ts";
import { workerPod } from "../pod.ts";
import type { ServiceLink } from "../profile.ts";
import { presence } from "./api.ts";
import { type channel, exchange } from "./channel.ts";
import { type RelayGate, workerWindow } from "./gate.ts";
import { runBearer } from "./worker-callback.ts";

// The worker preflight and live inspection must agree on what can be
// inspected. Identity and ownership checks still apply to a valid Pod.
const pod = z
	.object({
		apiVersion: z.literal("v1"),
		kind: z.literal("Pod"),
		metadata: z.object({ uid: z.string().regex(/^[a-zA-Z0-9-]{1,128}$/) }).passthrough(),
		spec: z
			.object({ containers: z.array(z.looseObject({ name: z.string().min(1) })).min(1) })
			.passthrough(),
	})
	.passthrough();
const inspection = pod.nullable();

// A completed error response can mean optional data is unavailable.
// An interrupted sample must still close the channel and fence recovery.
function optionalFailure(error: unknown) {
	if (error instanceof WorkerApiResponseError) return null;
	throw error;
}

// The API identity accepts no paths, method names, pod bodies, or selectors.
export function workerOperations(link: ServiceLink, api: WorkerApi) {
	if (link.access !== "worker") throw new Error("Worker profile required");
	let submitted = false;
	const message = z.discriminatedUnion("op", [
		z.strictObject({ op: z.literal("read") }),
		z.strictObject({ op: z.literal("inspect") }),
		z.strictObject({ op: z.literal("logs") }),
		z.strictObject({ op: z.literal("metrics") }),
		z.strictObject({ op: z.literal("remove"), uid: z.string().regex(/^[a-zA-Z0-9-]{1,128}$/) }),
		z.strictObject({
			op: z.literal("create"),
			token: runBearer(link.contract.runId),
			deadline: z.int().positive(),
		}),
	]);
	function submit(request: { token: string; deadline: number }, now: number) {
		// Only the first request can prove that this service never sent a create.
		if (submitted) throw new Error("Grant spent");
		submitted = true;
		if (now >= request.deadline) return { withheld: true };
		return create(link, api, request, now);
	}
	async function execute(input: unknown) {
		const request = message.parse(input);
		const now = Date.now();
		if (link.access !== "worker") throw new Error("Operation unavailable");
		if (request.op === "create") {
			return submit(request, now);
		}
		if (now >= link.expiresAt) throw new Error("Operation unavailable");
		switch (request.op) {
			case "read": {
				const pod = await api.read();
				if (Date.now() >= link.expiresAt) throw new Error("Credential expired");
				if (!inspection.safeParse(pod).success)
					throw new WorkerApiResponseError("invalid inspection");
				return presence(link, pod);
			}
			case "inspect":
				return api.read();
			case "logs":
				return api
					.logs()
					.then((logs) => logs.slice(-8000))
					.catch(optionalFailure);
			case "metrics":
				return api.metrics().catch(optionalFailure);
			case "remove":
				await api.remove(request.uid);
				return { removed: true };
		}
	}
	return (input: unknown) =>
		execute(input).catch((error) => {
			if (error instanceof WorkerApiResponseError) return { apiFailure: true };
			throw error;
		});
}

export class SubmissionWithheld extends Error {}

export function isolatedApi(
	c: ReturnType<typeof channel>,
	gate: Pick<RelayGate, "deadline" | "failed" | "lost" | "requireRecovery">,
): WorkerApi {
	async function call(input: { op: string; uid?: string; token?: string | undefined }) {
		let reply: unknown;
		let prepared = false;
		let checking = false;
		try {
			reply = await exchange(c, () => {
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
		if (
			input.op !== "metrics" &&
			z.strictObject({ apiFailure: z.literal(true) }).safeParse(reply).success
		) {
			// Only inspect measures the named read. Write failures belong
			// to the durable submission or cleanup on the original row.
			if (input.op === "inspect") gate.failed();
			throw new WorkerApiResponseError("worker API request failed");
		}
		return reply;
	}
	return {
		async create(body) {
			const token = body.spec?.containers[0]?.env?.find(
				(e) => e.name === "WARREN_API_TOKEN",
			)?.value;
			const response = await call({ op: "create", token });
			if (z.strictObject({ withheld: z.literal(true) }).safeParse(response).success)
				throw new SubmissionWithheld();
			const refusal = z
				.strictObject({ refusal: z.enum(["Forbidden", "Invalid"]) })
				.safeParse(response);
			if (refusal.success) throw new PodCreateRefused(refusal.data.refusal);
			return z.strictObject({ pod }).parse(response).pod as NonNullable<
				Awaited<ReturnType<WorkerApi["read"]>>
			>;
		},
		async read() {
			const result = inspection.safeParse(await call({ op: "inspect" }));
			if (!result.success) {
				gate.failed();
				throw new WorkerApiResponseError("invalid inspection");
			}
			return result.data as Awaited<ReturnType<WorkerApi["read"]>>;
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
	link: ServiceLink,
	api: WorkerApi,
	request: { deadline: number; token: string },
	now: number,
) {
	if (
		request.deadline > now + DIRECT_DISPATCH_GRANT_MS ||
		request.deadline > link.expiresAt - workerWindow
	)
		throw new Error("Grant expired");
	try {
		return { pod: await api.create(workerPod(link.contract, request.token)) };
	} catch (error) {
		if (error instanceof PodCreateRefused) return { refusal: error.reason };
		throw error;
	}
}
