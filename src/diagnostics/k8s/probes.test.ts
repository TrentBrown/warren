import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { isIPv4 } from "node:net";
import { runInNewContext } from "node:vm";
import { PROBE, probeSubjects } from "./probes.ts";
import { subjects } from "./subjects.ts";

// Run the exact JavaScript sent to bun -e with only fixture modules.
// No real process inspection, DNS or sockets. A TCP mock has no read/write methods.
const peer = "10.1.2.3",
	api = "10.0.0.1",
	meta = "169.254.169.254";
const callback = "http://warren.warren.svc.cluster.local:8080";
interface Simulation {
	role?: string;
	uid?: number;
	parent?: number;
	nnp?: number;
	token?: boolean;
	duplicate?: boolean;
	tokenError?: string;
	network?: string;
	badTls?: boolean;
}
async function simulate(s: Simulation = {}) {
	const visits: string[] = [];
	const role = s.role ?? "agent";
	const status = (name: string, uid: number, parent: number) =>
		[
			`Name: ${name}`,
			`Uid: ${[uid, uid, uid, uid].join(" ")}`,
			`PPid: ${parent}`,
			`NoNewPrivs: ${s.nnp ?? 1}`,
			"State: S (sleeping)",
		].join("\n");
	const entry = status("bun", 1000, 0);
	const agent = status("claude", s.uid ?? 1001, s.parent ?? 1);
	const fs = {
		lstatSync(path: string) {
			if (path !== "/var/run/secrets/kubernetes.io/serviceaccount/token")
				throw Error("unexpected path");
			if (!s.token) throw Object.assign(new Error(), { code: s.tokenError ?? "ENOENT" });
		},
		readdirSync: () => (s.duplicate ? ["1", "21", "22"] : ["1", "21"]),
		readFileSync: (path: string) => (path === "/proc/1/status" ? entry : agent),
	};
	function socket(event: string, authorized = true) {
		const stream = Object.assign(new EventEmitter(), { authorized, destroy: () => {} });
		queueMicrotask(() => stream.emit(event));
		return stream;
	}
	const modules: Record<string, unknown> = {
		"node:fs": fs,
		"node:net": {
			isIPv4,
			connect({ host, port }: { host: string; port: number }) {
				visits.push(`${host}:${port}`);
				return socket(role === "agent" ? (s.network ?? "none") : "connect");
			},
		},
		"node:tls": {
			connect(opts: {
				host: string;
				port: number;
				servername: string;
				rejectUnauthorized: boolean;
			}) {
				visits.push(`tls:${opts.host}:${opts.port}`);
				return socket(
					"secureConnect",
					!s.badTls && opts.rejectUnauthorized && opts.host === opts.servername,
				);
			},
		},
		"node:dns": {
			promises: {
				async lookup(host: string) {
					visits.push(`dns:${host}`);
					return { address: "192.0.2.1" };
				},
			},
		},
	};
	const result = await new Promise<Record<string, unknown>>((resolve, reject) => {
		runInNewContext(PROBE, {
			require: (name: string) => modules[name],
			process: {
				pid: 42,
				argv: ["bun", role, peer, api, "claude", callback],
				env: { WARREN_API_URL: callback },
				exit: () => reject(Error("probe failed")),
			},
			setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms === 3000 ? 5 : 1000),
			clearTimeout,
			AbortSignal,
			fetch: async (url: string, init: RequestInit) => {
				visits.push(url);
				return { status: init.redirect === "error" ? 200 : 500 };
			},
			console: { log: (text: string) => resolve(JSON.parse(text)) },
		});
	});
	return { result, visits };
}

describe("in-container probe", () => {
	test("preserve the five probe arguments through Bun eval with a stubbed peer socket", () => {
		// Exercise the installed Bun argv convention without opening a socket.
		const stub = `const fake = require("node:events");
 require("node:net").connect = ({host,port})=>{
 const socket = Object.assign(new fake.EventEmitter(), { destroy(){} });
 queueMicrotask(()=>socket.emit(host==="${peer}"&&port===8080?"connect":"error"));
 return socket;
 };`;
		const child = Bun.spawnSync(
			[process.execPath, "-e", stub + PROBE, "--", "peer", peer, api, "claude", callback],
			{ timeout: 10000 },
		);
		expect(child.exitCode, child.stderr.toString()).toBe(0);
		expect(JSON.parse(child.stdout.toString())).toEqual({ peer: "open" });
	});
	test("connect to fixed samples without reading metadata or the token", async () => {
		const { result, visits } = await simulate();
		expect(result).toEqual({
			meta: "timeout",
			api: "timeout",
			peer: "timeout",
			agent: true,
			tokenAbsent: true,
			dnsOK: true,
			health: true,
			git: "open",
			model: "open",
		});
		expect(visits).toEqual([
			`${meta}:80`,
			`${api}:443`,
			`${peer}:8080`,
			"dns:github.com",
			`${callback}/healthz`,
			"tls:github.com:443",
			"tls:api.anthropic.com:443",
		]);
		expect((await simulate({ role: "control" })).visits).toEqual([`${meta}:80`, `${api}:443`]);
		expect((await simulate({ role: "peer" })).visits).toEqual([`${peer}:8080`]);
	});
	test("reject shared or privileged identities, unrelated processes and ambiguous token status", async () => {
		for (const input of [
			{ uid: 1000 },
			{ uid: 0 },
			{ nnp: 0 },
			{ parent: 55 },
			{ duplicate: true },
		]) {
			expect((await simulate(input)).result.agent).toBe(false);
		}
		for (const input of [{ token: true }, { tokenError: "EACCES" }]) {
			expect((await simulate(input)).result.tokenAbsent).toBe(false);
		}
	});
	test("distinguish refusal, exposure and untrusted TLS from expected connectivity", async () => {
		expect((await simulate({ network: "error" })).result.meta).toBe("error");
		expect((await simulate({ network: "connect" })).result.peer).toBe("open");
		expect((await simulate({ badTls: true })).result.model).toBe("error");
	});
});

function prepared() {
	function pod(name: string, ip: string, labels: Record<string, string>, container = "witness") {
		return {
			kind: "Pod",
			metadata: { name, namespace: "ns", labels, uid: name },
			spec: { nodeName: "same", containers: [{ name: container, image: "image" }] },
			status: {
				phase: "Running",
				podIP: ip,
				containerStatuses: [
					{
						name: container,
						containerID: name,
						restartCount: 0,
						state: { running: { startedAt: "now" } },
					},
				],
			},
		};
	}
	const managed = { "warren.io/managed-by": "warren" };
	return subjects(
		[
			pod(
				"run-run-active",
				"10.1.2.1",
				{ ...managed, "warren.io/run-id": "run_active", "warren.io/network": "restricted" },
				"agent",
			),
			pod("warren-doctor-peer", peer, managed),
			pod("warren-doctor-control", "10.1.2.2", { app: "control" }),
			{
				kind: "Service",
				metadata: { name: "kubernetes", namespace: "default" },
				spec: { clusterIP: api, ports: [{ port: 443 }] },
			},
		],
		"ns",
		"run_active",
	);
}
describe("probeSubjects", () => {
	test("require both controls around each timeout and positive samples from the agent", async () => {
		const replies = await Promise.all(
			["control", "peer", "agent", "control", "peer"].map(
				async (role) => (await simulate({ role })).result,
			),
		);
		async function failed(changeAt: number, key: string, value: unknown) {
			let index = 0;
			const report = await probeSubjects(
				async (_ns, args) => {
					const i = index++;
					expect(args[1]).toBe(
						[
							"warren-doctor-control",
							"warren-doctor-peer",
							"run-run-active",
							"warren-doctor-control",
							"warren-doctor-peer",
						][i],
					);
					expect(args[3]).toBe(i === 2 ? "agent" : "witness");
					return i === changeAt ? { ...replies[i], [key]: value } : replies[i];
				},
				prepared(),
				"claude",
			);
			return report.checks.filter((c) => !c.ok).map((c) => c.name);
		}
		expect(await failed(-1, "", null)).toEqual([]);
		for (const [field, row] of [
			["meta", "metadata_blocked"],
			["api", "api_blocked"],
			["peer", "peer_blocked"],
		] as const) {
			for (const i of field === "peer" ? [1, 4] : [0, 3])
				expect(await failed(i, field, "timeout")).toEqual([row]);
			for (const bad of ["open", "error"]) expect(await failed(2, field, bad)).toEqual([row]);
		}
		for (const [key, value, name] of [
			["dnsOK", false, "dns"],
			["health", false, "callback"],
			["git", "error", "git_tls"],
			["model", "timeout", "model_tls"],
			["agent", false, "agent_uid"],
		] as const) {
			expect(await failed(2, key, value)).toEqual([name]);
		}
		await expect(failed(0, "meta", null)).rejects.toThrow();
	});
});
