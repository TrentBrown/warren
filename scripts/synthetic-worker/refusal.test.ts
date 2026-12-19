import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRepos } from "../../src/db/repos/index.ts";
import { withDb } from "../../src/db/testing.ts";
import { RunEventBroker } from "../../src/runs/events.ts";
import { LifecycleStreamBroker } from "../../src/runs/lifecycle-stream.ts";
import { podNameForRun } from "../../src/runtime/k8s/pod-name.ts";
import { workerApi } from "../../src/runtime/remote/client.ts";
import { RemoteWorker } from "../../src/runtime/remote/controller.ts";
import { workerStatus } from "../../src/runtime/remote/history.ts";
import { namespace } from "../../src/runtime/remote/pod.ts";
import { ExternalApi, testConfig, tlsFixture } from "./test/external.ts";

function failure(code: number, reason: string, name?: string) {
	return {
		apiVersion: "v1",
		kind: "Status",
		status: "Failure",
		reason,
		code,
		message: "private rejection detail",
		details: { kind: code === 422 ? "Pod" : "pods", name },
	};
}

async function fixture() {
	const root = mkdtempSync(join(tmpdir(), "warren-refusal-"));
	const tls = tlsFixture(root);
	const handle = await withDb();
	const repos = createRepos(handle.db);
	const broker = new RunEventBroker();
	const stream = new LifecycleStreamBroker();
	const config = testConfig();
	const name = podNameForRun(config.contract.runId);
	const paths: string[] = [];
	const replies = {
		create: Response.json(failure(403, "Forbidden"), { status: 403 }),
		read: Response.json(failure(404, "NotFound", name), { status: 404 }),
	};
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		tls,
		fetch(request) {
			paths.push(`${request.method} ${new URL(request.url).pathname}`);
			return (request.method === "POST" ? replies.create : replies.read).clone();
		},
	});
	Object.assign(config, { apiIp: "127.0.0.1", apiPort: server.port, apiCa: tls.cert });
	return {
		repos,
		stream,
		name,
		config,
		paths,
		replies,
		owner: () => new RemoteWorker(config, repos, broker, workerApi(config), stream),
		next: new RemoteWorker(testConfig(), repos, broker, new ExternalApi()),
		async [Symbol.asyncDispose]() {
			await server.stop(true);
			await handle.close();
			rmSync(root, { recursive: true, force: true });
		},
	};
}

for (const [code, reason] of [
	[403, "Forbidden"],
	[422, "Invalid"],
] as const) {
	test(`create ${code} consumes the grant and releases only after verified absence`, async () => {
		await using f = await fixture();
		const worker = f.owner();
		f.replies.create = Response.json(failure(code, reason, code === 422 ? f.name : undefined), {
			status: code,
		});
		const events = f.stream.subscribe();
		try {
			const rows = await Promise.all([worker.dispatch(worker.id), worker.dispatch(worker.id)]);
			for (const row of rows) {
				expect(row).toMatchObject({ state: "failed", failureReason: "spawn_failed" });
				expect(row.reapedAt).toBeTruthy();
				expect(row.startedAt).toBeNull();
				expect(row.renderedAgentJson).toMatchObject({ refusal: reason });
				expect(JSON.stringify(row)).not.toContain("private rejection detail");
			}
			expect((await events.next()).value).toMatchObject({ hook: "worker_state", state: "queued" });
			expect((await events.next()).value).toMatchObject({ hook: "worker_state", state: "failed" });
			expect((await events.next()).value).toMatchObject({ hook: "worker_state", state: "failed" });
		} finally {
			await events.return();
		}
		await f.owner().tick();
		expect((await f.owner().dispatch(worker.id)).state).toBe("failed");
		expect((await f.owner().cancel(worker.id)).alreadyTerminal).toBe(true);
		expect((await workerStatus(worker.id, f.repos)).workerPhase).toBe("creation refused");
		expect(JSON.stringify(await f.repos.events.listByRun(worker.id))).not.toContain(
			"private rejection detail",
		);
		const pods = `/api/v1/namespaces/${namespace}/pods`;
		expect(f.paths).toEqual([`POST ${pods}`, `GET ${pods}/${f.name}`]);
		expect((await f.next.dispatch(f.next.id)).state).toBe("running");
	});
}

test("a refusal survives restart and relock, but a pod or unverified lookup keeps ownership", async () => {
	await using f = await fixture();
	const worker = f.owner();
	f.replies.read = Response.json({
		apiVersion: "v1",
		kind: "Pod",
		metadata: { namespace, name: f.name, uid: "other" },
	});
	const row = await worker.dispatch(worker.id);
	expect(row.state).toBe("failed");
	expect(row.reapedAt).toBeNull();
	expect((await workerStatus(row.id, f.repos)).workerPhase).toBe("creation refused, pod present");
	f.config.admit = false;
	const ip = f.config.apiIp;
	f.config.apiIp = "127.0.0.2";
	await f.owner().tick();
	expect(f.paths).toHaveLength(2);
	expect(await f.next.availableId()).toBeUndefined();
	f.config.apiIp = ip;
	for (const reply of [
		Response.json({}, { status: 503 }),
		Response.json(failure(404, "NotFound", "other"), { status: 404 }),
		Response.json({ ...failure(404, "NotFound", f.name), code: 403 }, { status: 404 }),
	]) {
		f.replies.read = reply;
		await f.owner().tick();
		expect(await f.next.availableId()).toBeUndefined();
		await expect(f.next.dispatch(f.next.id)).rejects.toThrow("previous");
	}
	f.replies.read = Response.json(failure(404, "NotFound", f.name), { status: 404 });
	await f.owner().tick();
	expect(await f.next.availableId()).toBe(f.next.id);
	expect(f.paths.filter((p) => !p.startsWith("GET "))).toHaveLength(1);
});

for (const [label, code, body] of [
	["non-JSON", 403, "Forbidden"],
	["success envelope", 403, { ...failure(403, "Forbidden"), status: "Success" }],
	["wrong code", 403, failure(422, "Invalid")],
	["different name", 403, failure(403, "Forbidden", "different")],
	["wrong group", 403, { ...failure(403, "Forbidden"), details: { kind: "pods", group: "other" } }],
	[
		"conflicting UID",
		403,
		{ ...failure(403, "Forbidden"), details: { kind: "pods", uid: "other" } },
	],
	["wrong resource", 403, { ...failure(403, "Forbidden"), details: { kind: "secrets" } }],
	["missing name", 422, failure(422, "Invalid")],
	["conflict", 409, failure(409, "AlreadyExists")],
	["wrong reason", 422, failure(422, "Forbidden")],
	["server failure", 500, failure(500, "InternalError")],
	["successful HTTP status", 201, failure(403, "Forbidden")],
] as const) {
	test(`ambiguous create (${label}) stays blocked even after NotFound`, async () => {
		await using f = await fixture();
		f.replies.create =
			typeof body === "string"
				? new Response(body, { status: code })
				: Response.json(body, { status: code });
		const worker = f.owner();
		expect((await worker.dispatch(worker.id)).state).toBe("queued");
		await f.owner().tick();
		await worker.cancel(worker.id);
		await f.owner().tick();
		expect((await f.repos.runs.require(worker.id)).reapedAt).toBeNull();
		expect(await f.next.availableId()).toBeUndefined();
		expect(f.paths.filter((p) => !p.startsWith("GET "))).toHaveLength(1);
	});
}

for (const step of ["create", "read"] as const) {
	for (const metadata of [{ name: "other" }, { namespace: "other" }, { uid: "other" }]) {
		test(`conflicting ${step} Status metadata ${JSON.stringify(metadata)} stays blocked`, async () => {
			await using f = await fixture();
			const status = step === "create" ? 422 : 404;
			const body = failure(status, step === "create" ? "Invalid" : "NotFound", f.name);
			f.replies[step] = Response.json({ ...body, metadata }, { status });
			const worker = f.owner();
			const row = await worker.dispatch(worker.id);
			expect(row.state).toBe(step === "create" ? "queued" : "failed");
			expect(row.reapedAt).toBeNull();
			await f.owner().tick();
			expect(await f.next.availableId()).toBeUndefined();
		});
	}
}

test("a successful create must also identify a core v1 pod", async () => {
	await using f = await fixture();
	const wrong = {
		apiVersion: "other.example/v1",
		kind: "Pod",
		metadata: { namespace, name: f.name },
	};
	f.replies.create = Response.json(wrong, { status: 201 });
	await expect(workerApi(f.config).create(wrong)).rejects.toThrow("invalid pod response");
});

for (const step of ["create", "read"] as const) {
	for (const conflict of ['"name":"other",', '"n\\u0061me":"other",', '"namespace":"other",']) {
		test(`conflicting ${step} identity ${conflict} cannot release a grant`, async () => {
			await using f = await fixture();
			const status = step === "create" ? 422 : 404;
			const body = failure(status, step === "create" ? "Invalid" : "NotFound", f.name);
			const text = JSON.stringify(body).replace('"name":', `${conflict}"name":`);
			f.replies[step] = new Response(text, { status });
			const worker = f.owner();
			const row = await worker.dispatch(worker.id);
			expect(row.state).toBe(step === "create" ? "queued" : "failed");
			expect(row.reapedAt).toBeNull();
			await f.owner().tick();
			expect(await f.next.availableId()).toBeUndefined();
		});
	}
}

test("only the requested pod can be reported present after refusal", async () => {
	await using f = await fixture();
	const worker = f.owner();
	const pod = { apiVersion: "v1", kind: "Pod", metadata: { namespace, name: f.name } };
	for (const value of [
		{ ...pod, apiVersion: "other.example/v1" },
		{ ...pod, apiVersion: undefined },
		{ ...pod, kind: "Service" },
		{ ...pod, metadata: { namespace, name: "other" } },
		{ ...pod, metadata: { namespace: "other", name: f.name } },
		{ ...pod, metadata: { name: f.name } },
	]) {
		f.replies.read = Response.json(value);
		await worker.dispatch(worker.id);
		await worker.tick();
		expect((await workerStatus(worker.id, f.repos)).workerPhase).toBe(
			"unavailable or identity mismatch",
		);
		expect(await f.next.availableId()).toBeUndefined();
	}
	expect(f.paths.filter((p) => !p.startsWith("GET "))).toHaveLength(1);
});

test("escaped quotes, colons and repeated names in distinct fields are unambiguous", async () => {
	await using f = await fixture();
	const body = failure(422, "Invalid", f.name);
	body.message = JSON.stringify({ name: 'a:b"c\\d' });
	f.replies.create = Response.json(
		{
			...body,
			metadata: {},
			details: { ...body.details, namespace, causes: [{ field: "name" }, { field: "spec" }] },
		},
		{ status: 422 },
	);
	const worker = f.owner();
	const row = await worker.dispatch(worker.id);
	expect(row.state).toBe("failed");
	expect(row.reapedAt).toBeTruthy();
});

for (const step of ["create", "read"] as const) {
	for (const corruption of ["rounded number", "invalid UTF-8"] as const) {
		test(`${step} Status with ${corruption} cannot resolve ownership`, async () => {
			await using f = await fixture();
			const status = step === "create" ? 422 : 404;
			const text = JSON.stringify(
				failure(status, step === "create" ? "Invalid" : "NotFound", f.name),
			);
			const code = `"code":${status}`;
			const bytes = Buffer.from(
				corruption === "rounded number" ? text.replace(code, `${code}.00000000000001`) : text,
			);
			if (corruption === "invalid UTF-8") bytes[bytes.indexOf("private")] = 0xff;
			f.replies[step] = new Response(bytes, { status });
			const worker = f.owner();
			const row = await worker.dispatch(worker.id);
			expect(row.state).toBe(step === "create" ? "queued" : "failed");
			expect(row.reapedAt).toBeNull();
			await f.owner().tick();
			expect(await f.next.availableId()).toBeUndefined();
		});
	}
}

for (const step of ["create", "read"] as const) {
	for (const token of ["1.00000000000000001", "1e-400", "2147483648", "0", "2147483647"]) {
		test(`${step} Status checks retryAfterSeconds token ${token}`, async () => {
			await using f = await fixture();
			const status = step === "create" ? 422 : 404;
			const failureBody = failure(status, step === "create" ? "Invalid" : "NotFound", f.name);
			const text = JSON.stringify(failureBody).replace(
				'"details":{',
				`"details":{"retryAfterSeconds":${token},`,
			);
			f.replies[step] = new Response(text, { status });
			const worker = f.owner();
			const row = await worker.dispatch(worker.id);
			await f.owner().tick();
			const valid = token === "0" || token === "2147483647";
			expect(row.state).toBe(valid || step === "read" ? "failed" : "queued");
			expect(Boolean(row.reapedAt)).toBe(valid);
			expect(await f.next.availableId()).toBe(valid ? f.next.id : undefined);
		});
	}
}
