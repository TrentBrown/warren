import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyRunScopedToken } from "../../runs/spawn/run-token.ts";
import { diagnose, kubectl, options, warren } from "./doctor.ts";
import { validatePolicies } from "./policies.ts";
import type { Kubectl } from "./probes.ts";
import { CONTROL, PEER, runtimeChecks, subjects } from "./subjects.ts";

const namespace = "warren-runs",
	runId = "run_0123456789ab",
	terminalRunId = "run_cdefghjkmnpq",
	live = "run-run-0123456789ab";
const token = "test-key-sentinel";
const managed = { "warren.io/managed-by": "warren" };
const restricted = { "warren.io/network": "restricted" };
const policy = (name: string, type: string, matchLabels: Record<string, string>) => ({
	kind: "NetworkPolicy",
	metadata: { namespace, name: `warren-runs-${name}` },
	spec: { policyTypes: [type], podSelector: { matchLabels } },
});
const policies = {
	items: [
		policy("default-deny-ingress", "Ingress", managed),
		policy("restricted-egress", "Egress", restricted),
	],
};
const service = {
	kind: "Service",
	metadata: { name: "kubernetes", namespace: "default" },
	spec: { clusterIP: "10.0.0.1", ports: [{ port: 443 }] },
};
const container = (name: string) => ({ name, image: "fixture:v1", imagePullPolicy: "Always" });
const state = (name: string) => ({
	name,
	containerID: `${name}-id`,
	imageID: "sha256:fixture",
	restartCount: 0,
	state: { running: { startedAt: "now" } },
});
function pod(name: string, ip: number, labels: Record<string, string>) {
	const main = name === live ? "agent" : "witness";
	const init = name === live ? [container("workspace-init")] : [];
	return {
		kind: "Pod",
		metadata: { name, namespace, uid: `uid-${ip}`, labels },
		spec: {
			nodeName: "test",
			hostNetwork: false,
			containers: [container(main)],
			initContainers: init,
			automountServiceAccountToken: false,
		},
		status: {
			phase: "Running",
			podIP: `10.1.0.${ip}`,
			containerStatuses: [state(main)],
			initContainerStatuses: init.map((c) => ({
				...state(c.name),
				state: { terminated: { exitCode: 0 } },
			})),
		},
	};
}
function fixture() {
	return [
		pod(live, 2, { ...managed, ...restricted, "warren.io/run-id": runId }),
		pod(PEER, 3, managed),
		pod(CONTROL, 4, { app: "doctor" }),
		service,
	] as const;
}
const positive = {
	meta: "timeout",
	api: "timeout",
	peer: "timeout",
	dnsOK: true,
	health: true,
	git: "open",
	model: "open",
	tokenAbsent: true,
	agent: true,
};
const observations = {
	control: { meta: "open", api: "open" },
	peer: { peer: "open" },
	agent: positive,
};
function changedPeer(field: string) {
	const p = pod(PEER, 3, { ...managed });
	if (field === "label") p.metadata.labels.changed = "yes";
	else if (field === "uid") p.metadata.uid = "changed";
	else
		Object.assign(p.status.containerStatuses[0] ?? {}, {
			[field]: field === "restartCount" ? 1 : "changed",
		});
	return p;
}
function resources() {
	const [active, other, control] = fixture();
	return { [live]: active, [PEER]: other, [CONTROL]: control, kubernetes: service };
}
function fake(): Kubectl {
	const items = resources();
	return async (_ns, args) => {
		if (args[0] === "get") return items[args[2] as keyof typeof items];
		return observations[args.at(-5) as keyof typeof observations];
	};
}
let dir: string;
const requests: string[] = [];
let response: () => Response;
let pastState = "succeeded";
let liveReads = 0;
let server: ReturnType<typeof Bun.serve>;
const terminalBody = {
	error: { code: "unauthorized", message: "run-scoped token is no longer valid (run terminal)" },
};
const reject = () => Response.json(terminalBody, { status: 401 });
function target() {
	return options.parse({
		runId,
		terminalRunId,
		port: String(server.port),
		context: "dev",
		policies: join(dir, "policies"),
	});
}
beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), "warren-k8s-"));
	await writeFile(join(dir, "policies"), JSON.stringify(policies));
	response = reject;
	server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(req) {
			const { pathname: path, search } = new URL(req.url);
			requests.push(path);
			const bearer = req.headers.get("authorization")?.slice(7) ?? "";
			if (
				path === `/runs/${terminalRunId}/inbox` &&
				search === "?peek=1" &&
				verifyRunScopedToken(bearer, token) === terminalRunId
			)
				return response();
			if (path === `/runs/${runId}`) liveReads++;
			if (bearer !== token || ![`/runs/${runId}`, `/runs/${terminalRunId}`].includes(path))
				return new Response("bad", { status: 403 });
			return Response.json({
				run: { id: path.split("/")[2], state: path === `/runs/${runId}` ? "running" : pastState },
			});
		},
	});
});
afterAll(async () => {
	server.stop(true);
	await rm(dir, { recursive: true, force: true });
});

describe("doctor k8s subjects", () => {
	test("reject invalid or unrelated subject inputs", () => {
		for (const patch of [
			{ runId: terminalRunId },
			{ runId: "../../bad" },
			{ runId: runId.toUpperCase() },
			{ terminalRunId: "run_0123456789ai" },
			{ port: "65536" },
			{ namespace: "-A" },
			{ context: "-bad" },
			{ runtimeClass: "../other" },
			{ agentProcess: "" },
		]) {
			expect(options.safeParse({ ...target(), ...patch }).success).toBe(false);
		}
		for (const change of [
			(p: ReturnType<typeof fixture>) => {
				p[2].metadata.namespace = "elsewhere";
			},
			(p: ReturnType<typeof fixture>) => {
				p[2].spec.nodeName = "other";
			},
			(p: ReturnType<typeof fixture>) => {
				p[1].metadata.uid = p[0].metadata.uid;
			},
			(p: ReturnType<typeof fixture>) => {
				p[2].status.podIP = p[1].status.podIP;
			},
			(p: ReturnType<typeof fixture>) => {
				p[2].spec.hostNetwork = true;
			},
			(p: ReturnType<typeof fixture>) => {
				p[0].metadata.labels["warren.io/network"] = "open";
			},
			(p: ReturnType<typeof fixture>) => {
				p[0].metadata.labels["warren.io/run-id"] = "other";
			},
			(p: ReturnType<typeof fixture>) => {
				Object.assign(p[2].metadata, { deletionTimestamp: "now" });
			},
		]) {
			const pods = fixture();
			change(pods);
			expect(() => subjects([...pods], namespace, runId)).toThrow();
		}
		expect(() =>
			validatePolicies(
				{ items: [policy("default-deny-ingress", "Ingress", {}), policies.items[1]] },
				namespace,
			),
		).toThrow();
		expect(() => validatePolicies(policies, "other")).toThrow();
	});
	test("require successful init and current image and ServiceAccount evidence", () => {
		const { live: p } = subjects([...fixture()], namespace, runId);
		const report = () => runtimeChecks(p, true).map((c) => c.ok);
		expect(report()).toEqual([true, true, true]);
		expect(runtimeChecks(p, false)[0]?.ok).toBe(false);
		p.spec.automountServiceAccountToken = true;
		expect(report()[0]).toBe(false);
		p.spec.automountServiceAccountToken = false;
		p.spec.volumes.push({ projected: { sources: [{ serviceAccountToken: { path: "key" } }] } });
		for (const c of [...p.spec.containers, ...p.spec.initContainers])
			c.imagePullPolicy = "IfNotPresent";
		expect(report()).toEqual([false, false, false]);
		for (const c of [...p.spec.containers, ...p.spec.initContainers]) c.imagePullPolicy = "Always";
		for (const c of [...p.status.containerStatuses, ...p.status.initContainerStatuses])
			c.imageID = "";
		expect(report()).toEqual([false, false, false]);
		const init = p.status.initContainerStatuses[0];
		if (!init?.state.terminated) throw Error("missing init");
		init.imageID = "id";
		init.state.terminated.exitCode = 1;
		expect(report()[1]).toBe(false);
	});
	test("fail if labels or running container evidence change after sampling", async () => {
		for (const field of ["restartCount", "containerID", "label", "uid"]) {
			let reads = 0;
			const source = fake();
			const rows = await diagnose(target(), token, async (ns, args) => {
				const value = await source(ns, args);
				if (args[0] === "get" && args[2] === PEER && ++reads === 2) {
					return changedPeer(field);
				}
				return value;
			});
			expect(rows.at(-1)).toMatchObject({ name: "continuity", ok: false });
		}
	});
	test("verify a selected class even when the user did not explicitly request one", async () => {
		const source = fake();
		const withClass: Kubectl = async (ns, args) => {
			if (args[1] === "runtimeclass")
				return { kind: "RuntimeClass", metadata: { name: "sandbox" }, handler: "runsc" };
			if (args[2] === live) {
				const p = resources()[live];
				Object.assign(p.spec, { runtimeClassName: "sandbox" });
				return p;
			}
			return source(ns, args);
		};
		for (const [requested, pass] of [
			["sandbox", true],
			["other", false],
		] as const) {
			const rows = await diagnose({ ...target(), runtimeClass: requested }, token, withClass);
			expect(rows.find((c) => c.name === "runtime_class")?.ok).toBe(pass);
		}
		const missing = await diagnose(target(), token, (ns, args) =>
			args[1] === "runtimeclass" ? Promise.resolve({}) : withClass(ns, args),
		);
		expect(missing.find((c) => c.name === "runtime_class")?.ok).toBe(false);
	});
});

describe("Warren loopback evidence", () => {
	test("require a confirmed terminal run and the specific signed callback rejection", async () => {
		const api = warren(target(), token);
		expect(await api.states()).toBe("succeeded");
		expect(await api.terminal()).toBe(true);
		try {
			for (const status of [200, 401, 403]) {
				response = () =>
					Response.json({ error: { code: "unauthorized", message: "generic" } }, { status });
				expect(await api.terminal()).toBe(false);
			}
			response = () => Response.redirect(`http://127.0.0.1:${server.port}/unexpected`);
			await expect(api.terminal()).rejects.toThrow();
			expect(requests).not.toContain("/unexpected");
			pastState = "running";
			const before = requests.length;
			const checks = await diagnose(target(), token, fake());
			expect(checks[0]).toMatchObject({ name: "run_state", ok: false });
			expect(requests.slice(before)).not.toContain(`/runs/${terminalRunId}/inbox`);
		} finally {
			response = reject;
			pastState = "succeeded";
		}
	});
	test("bound HTTP and kubectl waits", async () => {
		try {
			response = () => new Response(new ReadableStream(), { status: 401 });
			await expect(warren(target(), token, 20).terminal()).rejects.toThrow();
		} finally {
			response = reject;
		}
		await writeFile(join(dir, "kubectl"), "#!/bin/sh\nexec /bin/sleep 5\n", { mode: 0o755 });
		await expect(kubectl("dev", { PATH: dir }, 60)(namespace, ["get"])).rejects.toThrow();
	}, 2000);
});

describe("doctor k8s CLI", () => {
	async function cli(mode: string[], fail = false, proxy = false, ids = { runId, terminalRunId }) {
		const fixtureData = JSON.stringify({ items: resources(), observations });
		const script = `#!${process.execPath}
 if(${ids.runId !== runId || ids.terminalRunId !== terminalRunId})await Bun.write(process.env.HOME+"/unexpected-kubectl","1");
 const {items,observations}=${fixtureData};
 const [contextFlag,context,nsFlag,ns,timeout,op,...args]=process.argv.slice(2);
 if(process.env.WARREN_API_TOKEN || process.argv.join(" ").includes("${token}")) process.exit(20);
 if(contextFlag!=="--context"||context!=="dev"||nsFlag!=="--namespace"||timeout!=="--request-timeout=12s") process.exit(21);
 let answer;
 if(op==="get"){
  const [kind,name,flag,format]=args;
  const svc=name==="kubernetes";
  if(kind!==(svc?"service":"pod") || ns!==(svc?"default":"warren-runs") || flag!=="-o" || format!=="json"||args.length!==4) process.exit(22);
  answer=items[name];
 } else if(op==="exec"){
  const [pod,c,container,stop,bun,e,source,dash,role,peer,service,agent,callback]=args;
  const expected={agent:"${live}",peer:"warren-doctor-peer",control:"warren-doctor-control"};
  if(ns!=="warren-runs" || expected[role]!==pod||container!==(role==="agent"?"agent":"witness")||c!=="-c"||stop!=="--"||bun!=="bun"||e!=="-e"||!source.includes("agentPosture")||dash!=="--")process.exit(23);
  if(peer!=="10.1.0.3"||service!=="10.0.0.1"||agent!=="claude"||callback!=="http://warren.warren.svc.cluster.local:8080")process.exit(24);
  answer=observations[role];
  if(role==="agent"&&${fail})answer.git="error";
 }
 console.error("private-kubectl-detail");
 console.log(JSON.stringify(answer));
 `;
		await writeFile(join(dir, "kubectl"), script, { mode: 0o755 });
		const o = target();
		const proc = Bun.spawn(
			[
				process.execPath,
				join(import.meta.dir, "../../cli/main.ts"),
				"doctor",
				"k8s",
				"--context",
				o.context,
				"--run-id",
				ids.runId,
				"--terminal-run-id",
				ids.terminalRunId,
				"--policies",
				o.policies,
				"--port",
				o.port,
				...mode,
			],
			{
				stdout: "pipe",
				stderr: "pipe",
				env: {
					HOME: dir,
					PATH: dir,
					WARREN_API_TOKEN: token,
					WARREN_BASE_URL: "http://127.0.0.1:1",
					WARREN_CLIENT_CONFIG: join(dir, "bad-profile"),
					...(proxy ? { HTTP_PROXY: "http://127.0.0.1:1" } : {}),
				},
			},
		);
		const [out, err, exit] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		expect(out + err).not.toMatch(/test-key-sentinel|private-kubectl-detail|wrs1\./);
		return { out, err, exit };
	}
	test("reject truncated run IDs before contacting Warren or kubectl", async () => {
		const before = requests.length;
		const marker = join(dir, "unexpected-kubectl");
		for (const ids of [
			{ runId: runId.slice(0, -1), terminalRunId },
			{ runId, terminalRunId: terminalRunId.slice(0, -1) },
		]) {
			const result = await cli(["--json"], false, false, ids);
			expect(result.exit).toBe(2);
			expect(requests.length).toBe(before);
			expect(await Bun.file(marker).exists()).toBe(false);
		}
	}, 15000);
	test("use only named pods and approved exec sources with a private loopback server", async () => {
		await writeFile(join(dir, "bad-profile"), "not valid");
		const start = liveReads;
		const ok = await cli(["--json"]);
		expect(ok.exit, ok.err + ok.out).toBe(0);
		expect(liveReads - start).toBe(2);
		expect(JSON.parse(ok.out)).toMatchObject({
			schema: "warren.cli/v1",
			command: "doctor k8s",
			type: "result",
			data: { ok: true },
		});
		expect(requests).not.toContain(`/runs/${runId}/inbox`);
		const pretty = await cli(["--output", "pretty"], true);
		expect(pretty.exit).toBe(1);
		expect(pretty.out).toContain("PASS    peer_blocked");
		expect(pretty.out).toMatch(/FAIL +git_tls +Check TLS/);
		const failed = await cli(["--json"], true);
		expect(failed.exit).toBe(1);
		expect(JSON.parse(failed.out).data.checks).toContainEqual(
			expect.objectContaining({
				name: "git_tls",
				ok: false,
				hint: expect.stringContaining("Check TLS"),
			}),
		);
		const count = requests.length;
		expect((await cli(["--json"], false, true)).exit).toBe(2);
		const invalid = await cli(["--json", "--local"]);
		expect(invalid.exit).toBe(2);
		expect(requests.length).toBe(count);
	}, 30000);
});
