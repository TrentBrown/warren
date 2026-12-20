import { readFileSync } from "node:fs";
import { z } from "zod";
import { secureRequest } from "../../../src/runtime/remote/https.ts";
import { callbackPort } from "../../../src/runtime/remote/pod.ts";
import { channelKey, inputJson, linkSchema } from "../../../src/runtime/remote/profile.ts";
import { verifyReturn } from "../../../src/runtime/remote/relay/callback.ts";

// The independent verifier never loads a Warren profile or either channel key.
export async function verifyDisposable(input: string) {
	const verifier = z
		.strictObject({ link: linkSchema, diagnosticKey: channelKey })
		.parse(inputJson(input));
	const { callbackIp, callbackCa } = verifier.link.contract;
	await verifyReturn(verifier, (path, token) =>
		secureRequest(`https://${callbackIp}:${callbackPort}${path}`, callbackCa, token, "GET"),
	);
}

if (import.meta.main) {
	try {
		if (process.argv.length !== 2) throw new Error();
		await verifyDisposable(readFileSync(0, "utf8"));
		console.log("Disposable return verified. Worker callback unverified. Dispatch locked.");
	} catch {
		console.error("Disposable return unverified. Dispatch locked.");
		process.exitCode = 1;
	}
}
