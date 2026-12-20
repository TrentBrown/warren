import { expect, test } from "bun:test";
import { join } from "node:path";
import { callbackProxy, receiveDiagnostic } from "../../../src/runtime/remote/relay/callback.ts";
import { channel, listen } from "../../../src/runtime/remote/relay/channel.ts";
import { tlsFixture } from "../../synthetic-worker/test/external.ts";
import { hostFixture } from "./host-fixture.ts";

// In the child only, emulate address translation at the HTTPS boundary.
// No request can reach the synthetic private address. Keep real TLS and CA validation.
const child = `
import { mock } from "bun:test";
import { request } from "node:https";
const send=request;
const {origin, input, destination}=await Bun.stdin.json();
const local=(url,options,cb)=>{
	if(url!==destination || options.method!=="GET" || options.rejectUnauthorized!==true)
		throw Error("wrong destination or method");
	return send(origin+new URL(url).pathname,options,cb);
};
mock.module("node:https",()=>({request:local}));
if((await import("node:https")).request!==local) throw Error("missing test transport");
const {verifyDisposable}=await import("./scripts/uks/remote/verify-return.ts");
await verifyDisposable(JSON.stringify(input));
`;

test("the independent verifier reads only its documented inputs and pins the configured TLS return", async () => {
	using f = hostFixture();
	const tls = tlsFixture(f.root);
	const link = { ...f.link, contract: { ...f.link.contract, callbackCa: tls.cert } };
	const verifier = { link, diagnosticKey: f.config.diagnosticKey };
	const c = channel("callback", link, f.config.callbackKey, join(f.root, "verifier"));
	const receiver = await listen(c, async (input) => receiveDiagnostic(verifier, input));
	const proxy = callbackProxy(c);
	let requests = 0;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		tls,
		fetch(req) {
			requests++;
			return proxy(req);
		},
	});
	async function verify(input: unknown) {
		const destination = `https://${link.contract.callbackIp}:8443/diagnostic-return`;
		const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", child], {
			cwd: join(import.meta.dir, "../../.."),
			stdin: new Blob([JSON.stringify({ input, origin: server.url.origin, destination })]),
			stderr: "pipe",
			stdout: "ignore",
			timeout: 5000,
		});
		return { code: await proc.exited, error: await new Response(proc.stderr).text() };
	}
	try {
		expect(await verify(verifier)).toEqual({ code: 0, error: "" });
		expect(requests).toBe(1);
		const wrongCA = {
			...link,
			contract: { ...link.contract, callbackCa: f.link.contract.callbackCa },
		};
		for (const invalid of [
			{ ...verifier, link: wrongCA },
			{ ...verifier, callbackKey: f.config.callbackKey },
			{ link },
		])
			expect((await verify(invalid)).code).toBe(1);
		expect(requests).toBe(1);
	} finally {
		await server.stop(true);
		await receiver.stop();
	}
}, 15000);
