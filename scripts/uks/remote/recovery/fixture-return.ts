// Translate the disposable endpoint to a private Unix socket. The certificate
// and the HTTPS request still use the pinned callback IP.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { callbackPort } from "../../../../src/runtime/remote/pod.ts";
import { type RelayLink, scope } from "../../../../src/runtime/remote/profile.ts";
import { receiveDiagnostic } from "../../../../src/runtime/remote/relay/callback.ts";
import { transport } from "./fixture-custody.ts";

type FixtureProfile = Parameters<typeof receiveDiagnostic>[0];
export function callback(root: string, tls: { key: string; cert: string }, mode: string) {
	const path = (name: string) => join(root, name);
	return Bun.serve({
		unix: path("return.sock"),
		tls,
		fetch(req) {
			const auth = /^Bearer ([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(
				req.headers.get("authorization") ?? "",
			);
			if (!auth || req.method !== "GET" || new URL(req.url).pathname !== "/diagnostic-return")
				return new Response(null, { status: 403 });
			const profile: FixtureProfile = JSON.parse(readFileSync(path("stage"), "utf8")).primary;
			try {
				return transport(root, scope(profile.link), () => {
					const answer = receiveDiagnostic(profile, { nonce: auth[1], proof: auth[2] });
					writeFileSync(path("received"), "GET");
					return Response.json(mode === "bad-proof" ? { answer: "0".repeat(64) } : answer);
				});
			} catch {
				return new Response(null, { status: 403 });
			}
		},
	});
}
export function forward(
	root: string,
	link: RelayLink,
	data: { scope: string; path: string; token: string },
) {
	const path = (name: string) => join(root, name);
	const placement = JSON.parse(readFileSync(path("verifier"), "utf8"));
	if (
		placement.node !== link.node ||
		placement.ip !== link.contract.callbackIp ||
		scope(link) !== data.scope ||
		data.path !== "/diagnostic-return" ||
		!/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(data.token)
	)
		throw new Error("Verifier refused");
	writeFileSync(path("pinned.pem"), link.contract.callbackCa, { mode: 0o600 });
	const result = Bun.spawnSync(
		[
			"curl",
			"-q",
			"--silent",
			"--fail",
			"--noproxy",
			"*",
			"--max-time",
			"3",
			"--unix-socket",
			path("return.sock"),
			"--cacert",
			path("pinned.pem"),
			"--header",
			"@-",
			"--write-out",
			"%{http_code}",
			`https://${placement.ip}:${callbackPort}${data.path}`,
		],
		{
			stdin: Buffer.from(`Authorization: Bearer ${data.token}\n`),
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	if (result.exitCode !== 0 || result.stderr.length) throw new Error("TLS refused");
	const out = new TextDecoder("utf-8", { fatal: true }).decode(result.stdout);
	return { status: Number(out.slice(-3)), text: out.slice(0, -3), validUtf8: true };
}
