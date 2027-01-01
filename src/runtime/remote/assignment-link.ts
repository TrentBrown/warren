import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, isAbsolute } from "node:path";
import { z } from "zod";
import { ValidationError } from "../../core/errors.ts";
import { isRunId, RUN_PLACEMENT } from "../../core/wire.ts";
import { inputJson } from "./profile.ts";

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const identity = {
	runId: z.string().refine(isRunId),
	base: sha,
	job: z.string().regex(/^agent-[a-f0-9]{32}$/),
};
const profile = z.strictObject({
	...identity,
	digest: z.string().regex(/^[a-f0-9]{64}$/),
	socket: z.string().min(2).max(100),
});
const status = z.strictObject({
	...identity,
	phase: z.enum([
		"pending",
		"accepted",
		"starting",
		"provisioning",
		"interactive",
		"checking",
		"cleanup-required",
		"account-check",
		"publishing",
		"complete",
		"failed",
		"cancelled",
	]),
	generation: z
		.string()
		.regex(/^[a-zA-Z0-9_-]{1,128}$/)
		.nullable(),
	stop: z.boolean(),
	account: z.boolean(),
	commit: sha.optional(),
	branch: z
		.string()
		.regex(/^refs\/heads\/warren\/agent-[a-f0-9]{32}$/)
		.optional(),
});
export type Observation = z.infer<typeof status>;
export type AssignmentProfile = z.infer<typeof profile>;

export function assignmentProfile(raw: string | undefined, allowed: boolean) {
	if (raw === undefined) return;
	try {
		const p = profile.parse(inputJson(raw));
		if (allowed && isAbsolute(p.socket) && !p.socket.includes("\0")) return p;
	} catch {
		/* do not echo the operator profile */
	}
	throw new ValidationError("Invalid Codex assignment configuration");
}

export function checkRequest(p: AssignmentProfile, body: unknown) {
	const schema = z.strictObject({
		placement: z.literal(RUN_PLACEMENT.kubernetes),
		assignment: z.literal("codex"),
		runId: z.literal(p.runId),
		base: z.literal(p.base),
		digest: z.literal(p.digest),
	});
	if (!schema.safeParse(body).success) throw new ValidationError("Codex assignment not approved");
}

export function assignmentKey(p: AssignmentProfile) {
	return createHash("sha256")
		.update(JSON.stringify([p.runId, p.base, p.job, p.digest]))
		.digest("hex");
}

// Only connect beneath a dedicated, private directory owned by the service user.
function exchange(path: string, request: string) {
	const dir = dirname(path);
	const parent = lstatSync(dir);
	const file = lstatSync(path);
	const uid = process.getuid?.();
	if (
		!parent.isDirectory() ||
		realpathSync(dir) !== dir ||
		!file.isSocket() ||
		[parent, file].some((f) => f.uid !== uid || (f.mode & 0o077) !== 0)
	)
		throw new Error();
	return new Promise<string>((resolve, reject) => {
		const socket = createConnection(path);
		const timer = setTimeout(() => socket.destroy(new Error()), 4000);
		let line = "";
		socket.on("connect", () => socket.write(`${request}\n`));
		socket.on("data", (chunk) => {
			line += chunk.toString("utf8");
			if (line.length > 2048) socket.destroy(new Error());
		});
		socket.on("error", reject);
		socket.on("close", () => {
			clearTimeout(timer);
			if (!/^[^\n]+\n$/.test(line)) reject(new Error());
			else resolve(line);
		});
	});
}

function validatePhase(data: Observation) {
	if (["pending", "accepted", "starting"].includes(data.phase) && data.generation)
		throw new Error();
	if (
		["provisioning", "interactive", "checking", "publishing"].includes(data.phase) &&
		!data.generation
	)
		throw new Error();
	if (["pending", "accepted", "publishing"].includes(data.phase) && data.stop) throw new Error();
}

export function validateObservation(p: AssignmentProfile, value: unknown) {
	const data = status.parse(value);
	if (data.runId !== p.runId || data.base !== p.base || data.job !== p.job) throw new Error();
	validatePhase(data);
	if (data.phase === "complete") {
		if (
			data.stop ||
			data.account ||
			!data.generation ||
			!data.commit ||
			data.branch !== `refs/heads/warren/${p.job}`
		)
			throw new Error();
	} else if (data.commit || data.branch) throw new Error();
	if ((data.phase === "cancelled" && !data.stop) || (data.phase === "failed" && data.stop))
		throw new Error();
	if (data.account && !["failed", "cancelled"].includes(data.phase)) throw new Error();
	return data;
}

export async function observe(p: AssignmentProfile, op: "inspect" | "start" | "cancel") {
	const { socket, ...proof } = p;
	return validateObservation(
		p,
		inputJson(await exchange(socket, JSON.stringify({ ...proof, op }))),
	);
}
