import { expect, test } from "bun:test";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { podNameForRun } from "../../../src/runtime/k8s/pod-name.ts";
import { workerApi } from "../../../src/runtime/remote/client.ts";
import { tlsFixture } from "../../synthetic-worker/test/external.ts";
import { hostLayout } from "./host.ts";
import { hostFixture } from "./host-fixture.ts";

test("stages isolated service units and exact traffic policy without credentials, then rolls back", () => {
	using f = hostFixture();
	const layout = hostLayout(JSON.stringify(f.link));
	const staged = join(f.root, "staged");
	const before = readdirSync(f.root);
	mkdirSync(staged);
	expect(() => hostLayout(JSON.stringify(f.profile))).toThrow();
	const files = JSON.stringify(layout.files);
	for (const privateValue of [
		f.config.diagnosticKey,
		f.config.apiKey,
		f.config.callbackKey,
		f.direct.apiToken,
		f.callback.key,
		f.root,
	])
		expect(files).not.toContain(privateValue);
	for (const [name, body] of Object.entries(layout.files)) writeFileSync(join(staged, name), body);
	const read = (name: string) => readFileSync(join(staged, name), "utf8");
	const policy = read("relay.nft");
	expect(policy.match(/policy drop/g)).toHaveLength(3);
	expect(policy.split("\n").filter((line) => line.includes("skuid"))).toEqual([
		"  meta skuid 61031 ip daddr 100.64.0.2 tcp dport 2222 accept",
		'  meta skuid 61031 oifname "lo" ip daddr 10.0.0.8 tcp dport 8443 accept',
		'  meta skuid 61032 oifname "lo" ip daddr 10.0.0.7 tcp dport 16443 accept',
	]);
	expect(policy.match(/iifname "lo"/g)).toHaveLength(2);
	for (const [role, uid] of [
		["forwarder", 61031],
		["api", 61032],
		["callback", 61033],
	] as const) {
		const unit = read(`warren-relay-${role}.service`);
		for (const directive of [
			`User=${uid}`,
			`RootDirectory=/var/lib/warren-relay/${role}`,
			"CapabilityBoundingSet=",
			"NetworkNamespacePath=/run/netns/warren-relay",
			"NoNewPrivileges=yes",
			"SocketBindDeny=any",
			"Requires=warren-relay-policy.service",
			"ProtectHome=yes",
		])
			expect(unit).toContain(directive);
		if (role === "forwarder") {
			expect(unit).toContain("IdentityAgent=none");
			expect(unit).toContain("StrictHostKeyChecking=yes");
			expect(unit).not.toContain("BindPaths=");
		} else {
			expect(unit).toContain(`/run/warren-${role}`);
			expect(unit).not.toContain(role === "callback" ? "/run/warren-api" : "/run/warren-callback");
		}
	}
	rmSync(staged, { recursive: true });
	expect(readdirSync(f.root)).toEqual(before);
});

// Run two real processes in distinct unprivileged namespaces. The host loopback
// canary and the service aliases must be unreachable across the namespace.
const bwrap = process.platform === "linux" ? Bun.which("bwrap") : null;
test.skipIf(!bwrap)(
	"denies ambient files, sockets and cross-namespace aliases in disposable service roots",
	async () => {
		using f = hostFixture();
		const decoys = [
			"home/operator",
			"etc/build",

			"etc/admin",
			"var/warren.db",
		];
		for (const name of decoys) {
			const path = join(f.root, name);
			mkdirSync(join(path, ".."), { recursive: true });
			writeFileSync(path, "private");
		}
		const canary = join(f.root, "agent.sock");
		const agent = createServer((socket) => socket.end("canary"));
		agent.listen(canary);
		await once(agent, "listening");
		const control = connect(canary);
		expect((await once(control, "data"))[0].toString()).toBe("canary");
		control.destroy();
		const host = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("admin") });
		const services = ["forwarder", "api", "callback"];
		for (const role of services) writeFileSync(join(f.root, role), role);
		try {
			for (const role of services) {
				const probe = `
 const role=process.argv[1];
 if(await Bun.file("/identity").text()!==role||process.env.SSH_AUTH_SOCK)throw Error("identity");
 for(const name of ${JSON.stringify([...decoys, ...services])})if(await Bun.file("/"+name).exists())throw Error("ambient file");
 for(const unix of [${JSON.stringify(canary)},"/run/agent.sock","/run/docker.sock","/run/warren-api/worker.sock","/run/warren-callback/worker.sock"]) {
   if(await Bun.connect({unix,socket:{data(){}}}).then(()=>true,()=>false))throw Error("ambient socket");
 }
 const endpoints=[16443,8443].map(port=>Bun.serve({hostname:"127.0.0.2",port,fetch:()=>new Response("alias")}));
 for(const port of [16443,8443])if(await (await fetch("http://127.0.0.2:"+port)).text()!=="alias")throw Error("alias");
 if(await fetch("http://127.0.0.1:${host.port}").then(()=>true,()=>false))throw Error("admin");
 console.log("sealed");
 await Bun.stdin.text();
 for(const server of endpoints)server.stop(true);
 `;
				const child = Bun.spawn(
					[
						bwrap ?? "bwrap",
						"--unshare-all",
						"--die-with-parent",
						"--clearenv",
						"--ro-bind",
						"/usr/lib",
						"/usr/lib",
						"--symlink",
						"usr/lib",
						"/lib",
						"--ro-bind",
						"/usr/lib64",
						"/usr/lib64",
						"--symlink",
						"usr/lib64",
						"/lib64",
						"--proc",
						"/proc",
						"--dev",
						"/dev",
						"--ro-bind",
						process.execPath,
						"/bun",
						"--ro-bind",
						join(f.root, role),
						"/identity",
						"/bun",
						"--no-env-file",
						"-e",
						probe,
						role,
					],
					{
						stdin: "pipe",
						stdout: "pipe",
						stderr: "pipe",
						env: { SSH_AUTH_SOCK: "/run/agent.sock" },
						timeout: 5000,
					},
				);
				try {
					const ready = await child.stdout.getReader().read();
					if (ready.done) throw new Error(await new Response(child.stderr).text());
					expect(new TextDecoder().decode(ready.value)).toContain("sealed");
					for (const port of [8443, 16443]) {
						const client = workerApi({ ...f.direct, apiIp: "127.0.0.2", apiPort: port });
						await expect(client.read()).rejects.toThrow();
						await expect(
							fetch(`http://127.0.0.2:${port}`, { signal: AbortSignal.timeout(500) }),
						).rejects.toThrow();
					}
				} finally {
					child.stdin.end();
					await child.exited;
				}
				expect(child.exitCode).toBe(0);
			}
		} finally {
			agent.close();
			host.stop(true);
		}
	},
	15000,
);

test.skipIf(process.platform !== "linux")(
	"the direct client still accepts an independent TLS API on 16443 and rejects the wrong CA",
	async () => {
		using f = hostFixture();
		const apiIp = "127.0.0.4";
		const tls = tlsFixture(f.root, apiIp);
		const api = { ...f.direct, apiIp, apiCa: tls.cert };
		const name = podNameForRun(api.contract.runId);
		let requests = 0;
		const server = Bun.serve({
			hostname: apiIp,
			port: api.apiPort,
			tls,
			fetch(req) {
				requests++;
				if (
					req.headers.get("authorization") !== `Bearer ${api.apiToken}` ||
					!new URL(req.url).pathname.endsWith(`/pods/${name}`)
				)
					return new Response(null, { status: 403 });
				return Response.json(
					{
						apiVersion: "v1",
						kind: "Status",
						status: "Failure",
						code: 404,
						reason: "NotFound",
						details: { kind: "pods", name },
					},
					{ status: 404 },
				);
			},
		});
		try {
			expect(server.port).toBe(16443);
			expect(await workerApi(api).read()).toBeNull();
			await expect(workerApi({ ...api, apiCa: f.direct.apiCa }).read()).rejects.toThrow();
			expect(requests).toBe(1);
		} finally {
			await server.stop(true);
		}
	},
);
