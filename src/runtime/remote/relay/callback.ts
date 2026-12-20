import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { channelKey, inputJson, type RelayLink, scope } from "../profile.ts";
import { type channel, exchange } from "./channel.ts";

type Verifier = { link: RelayLink; diagnosticKey: string };
const response = z.strictObject({ answer: channelKey });
const challenge = z.strictObject({ nonce: channelKey, proof: channelKey });
const route = "/diagnostic-return";

function proof(v: Verifier, phase: "request" | "reply", nonce: string) {
	if (Date.now() >= v.link.expiresAt) throw new Error("Expired rehearsal");
	return createHmac("sha256", Buffer.from(v.diagnosticKey, "hex"))
		.update(JSON.stringify(["diagnostic/1", scope(v.link), phase, nonce]))
		.digest("hex");
}
function check(actual: string, expected: string) {
	if (!timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(expected, "hex")))
		throw new Error("Diagnostic proof rejected");
}

// Warren alone answers this challenge. No worker ID, callback handler or database.
export function receiveDiagnostic(v: Verifier, input: unknown) {
	const { nonce, proof: mac } = challenge.parse(input);
	check(mac, proof(v, "request", nonce));
	return { answer: proof(v, "reply", nonce) };
}

// The disposable verifier accepts only a fresh answer bound to its own request.
export async function verifyReturn(
	v: Verifier,
	send: (
		path: string,
		token: string,
	) => Promise<{ status: number; validUtf8: boolean; text: string }>,
) {
	const nonce = randomBytes(32).toString("hex");
	const result = await send(route, `${nonce}.${proof(v, "request", nonce)}`);
	if (result.status !== 200 || !result.validUtf8 || Buffer.byteLength(result.text) > 256)
		throw new Error("Diagnostic unavailable");
	const { answer } = response.parse(inputJson(result.text));
	check(answer, proof(v, "reply", nonce));
}

// The TLS terminator only knows the local channel key. It cannot issue receipts.
export function callbackProxy(c: ReturnType<typeof channel>) {
	return async (req: Request) => {
		const denied = () => new Response(null, { status: 403 });
		try {
			const url = new URL(req.url);
			if (req.method !== "GET" || url.pathname !== route || url.search || req.body !== null)
				return denied();
			const match = /^Bearer ([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(
				req.headers.get("authorization") ?? "",
			);
			if (!match) return denied();
			const result = await exchange(c, { nonce: match[1], proof: match[2] }, 3000);
			return Response.json(response.parse(result), { headers: { "cache-control": "no-store" } });
		} catch {
			return denied();
		}
	};
}
