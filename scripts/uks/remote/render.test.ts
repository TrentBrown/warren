import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workerApi } from "../../../src/runtime/remote/client.ts";
import { namespace, workerPod } from "../../../src/runtime/remote/pod.ts";
import { loadProfile } from "../../../src/runtime/remote/profile.ts";
import { testConfig, tlsFixture, values } from "../../synthetic-worker/test/external.ts";
import { render } from "./render.ts";

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "worker-tls-"));
	const config = testConfig();
	const api = tlsFixture(root);
	config.apiCa = api.cert;
	const tls = tlsFixture(root, config.contract.callbackIp);
	Object.assign(config, tls);
	config.contract.callbackCa = tls.cert;
	const path = join(root, "config");
	writeFileSync(path, JSON.stringify(config));
	return {
		path,
		config,
		api,
		[Symbol.dispose]() {
			rmSync(root, { recursive: true, force: true });
		},
	};
}

test("locks deployment by default and pins identity, env, storage and egress to the actual worker", () => {
	using f = fixture();
	const { contract } = f.config;
	const input = JSON.stringify(contract);
	const closed = render(input);
	const kinds = closed.items.map((i) => i.kind);
	expect(kinds).toEqual([
		"Namespace",
		"Role",
		"ResourceQuota",
		"ServiceAccount",
		"RoleBinding",
		"NetworkPolicy",
		"PersistentVolumeClaim",
		"ValidatingAdmissionPolicy",
		"ValidatingAdmissionPolicyBinding",
	]);
	const obj = (kind: string) => JSON.stringify(closed.items.find((i) => i.kind === kind));
	expect(obj("Role")).not.toContain('"create"');
	expect(obj("Role")).not.toContain("secrets");
	expect(obj("Role")).toContain("resourceNames");
	expect(obj("ResourceQuota")).toContain('"count/pods":"0"');
	expect(obj("ResourceQuota")).toContain('"secrets":"0"');
	expect(obj("NetworkPolicy")).toContain('"ingress":[]');
	expect(obj("NetworkPolicy")).toContain(`${contract.callbackIp}/32`);
	expect(obj("NetworkPolicy")).not.toContain("53");
	expect(obj("PersistentVolumeClaim")).toContain("ReadWriteOnce");
	const open = render(input, ["--allow-one-verified-fixture"]);
	expect(open.items.map((i) => i.kind)).toEqual(["ResourceQuota", "Role"]);
	expect(JSON.stringify(open)).toContain('"count/pods":"1"');
	expect(JSON.stringify(open)).toContain('"create"');
	expect(render(input, ["--lock"]).items).toEqual(closed.items.slice(1, 3));
	const pod = workerPod(contract, "worker-token");
	const policy = obj("ValidatingAdmissionPolicy");
	for (const c of [...(pod.spec?.containers ?? []), ...(pod.spec?.initContainers ?? [])]) {
		expect(policy).toContain(c.image ?? "missing");
		for (const e of c.env ?? []) expect(policy).toContain(e.name);
		expect(c.securityContext?.allowPrivilegeEscalation).toBe(false);
	}
	expect(values(pod.spec?.initContainers?.[0]).WARREN_API_TOKEN).toBeUndefined();
	expect(values(pod.spec?.containers[0]).WARREN_API_URL).toBe(
		`https://${contract.callbackIp}:8443`,
	);
	expect(pod.spec?.automountServiceAccountToken).toBe(false);
	expect(pod.spec?.imagePullSecrets).toBeUndefined();
	expect(policy).toContain("external-controller");
	expect(policy).toContain("failurePolicy");
	expect(policy).not.toContain("worker-token");
	expect(JSON.stringify(pod)).not.toContain(f.config.apiToken);
	expect(JSON.stringify(pod)).not.toContain(f.config.signingKey);
});

test("refuses public, ambiguous, mutable or secret-bearing render inputs", () => {
	using f = fixture();
	const { contract } = f.config;
	expect(loadProfile(undefined, true)).toBeUndefined();
	expect(loadProfile(f.path, true)).toEqual(f.config);
	expect(() => loadProfile(f.path, false)).toThrow("Invalid");
	for (const patch of [
		{ worker: "latest" },
		{ init: contract.worker },
		{ callbackIp: "127.0.0.1" },
		{ callbackIp: "8.8.8.8" },
		{ callbackCa: f.config.key },
		{ apiToken: "token" },
		{ runId: "bad" },
		{ base: "main" },
	]) {
		expect(() => render(JSON.stringify({ ...contract, ...patch }))).toThrow();
	}
	expect(() => render(JSON.stringify(contract), ["--open"])).toThrow();
});

test("uses scoped TLS API requests and refuses redirects, wrong CA and ambiguous absence", async () => {
	using f = fixture();
	const config = f.config;
	const pod = workerPod(config.contract, "fixture");
	const seen: string[] = [];
	let status = 200;
	const api = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		tls: f.api,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			seen.push(`${request.method} ${path}`);
			if (request.headers.get("authorization") !== `Bearer ${config.apiToken}`)
				return new Response("", { status: 401 });
			if (status === 302) return Response.redirect(new URL("/refused", request.url));
			if (request.method === "DELETE")
				expect(await request.json()).toMatchObject({ preconditions: { uid: "uid" } });
			return Response.json(pod, { status });
		},
	});
	try {
		const local = { ...config, apiIp: "127.0.0.1", apiPort: api.port ?? 0 };
		const client = workerApi(local);
		await client.create(pod);
		expect(await client.read()).toEqual(pod);
		await client.logs();
		await client.metrics();
		await client.remove("uid");
		expect(seen).toHaveLength(5);
		expect(seen.every((v) => v.includes(`/namespaces/${namespace}/pods`))).toBe(true);
		status = 404;
		await expect(client.read()).rejects.toThrow();
		status = 302;
		await expect(client.read()).rejects.toThrow();
		expect(seen.some((v) => v.includes("refused"))).toBe(false);
		status = 200;
		await expect(
			workerApi({ ...local, apiCa: config.contract.callbackCa }).read(),
		).rejects.toThrow();
	} finally {
		await api.stop(true);
	}
});

test("refuses a trusted certificate for a different private endpoint before sending credentials", async () => {
	using f = fixture();
	let received = false;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		tls: { cert: f.config.cert, key: f.config.key },
		fetch() {
			received = true;
			return Response.json({ kind: "Pod" });
		},
	});
	try {
		const client = workerApi({
			...f.config,
			apiIp: "127.0.0.1",
			apiPort: server.port ?? 0,
			apiCa: f.config.contract.callbackCa,
		});
		await expect(client.read()).rejects.toThrow();
		expect(received).toBe(false);
	} finally {
		await server.stop(true);
	}
});
