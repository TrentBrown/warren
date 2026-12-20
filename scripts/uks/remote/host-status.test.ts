import { expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type RelayReport, safeRelayReport } from "../../../src/core/wire.ts";
import { createRepos } from "../../../src/db/repos/index.ts";
import { withDb } from "../../../src/db/testing.ts";
import { FakeProvider } from "../../../src/runtime/fake/fake-provider.ts";
import { RemoteWorker } from "../../../src/runtime/remote/controller.ts";
import { relayConfig } from "../../../src/runtime/remote/profile.ts";
import { basicReport, rehearsalStatus } from "../../../src/runtime/remote/relay/evidence.ts";
import { bearerAuth, publicReadAuth } from "../../../src/server/auth.ts";
import {
	depsFor,
	makeRecordingLogger,
	tcpUrl,
} from "../../../src/server/handlers/runs.test-helpers.ts";
import { startServer } from "../../../src/server/server.ts";
import { ExternalApi } from "../../synthetic-worker/test/external.ts";
import { doctor, hostFixture } from "./host-fixture.ts";

test("invalidates changed scope, unprotected, ambiguous or malformed evidence", () => {
	using f = hostFixture();
	const now = Date.now();
	const gate = rehearsalStatus(f.config, () => now);
	for (const patch of [
		{ peer: "100.64.0.3" },
		{ policy: "1".repeat(64) },
		{ hostPin: "9".repeat(64) },
		{ backend: crypto.randomUUID() },
		{ session: crypto.randomUUID() },
		{ node: 2 },
		{ contract: { ...f.link.contract, base: "0".repeat(40) } },
	]) {
		f.issue(f.good(now), { ...f.link, ...patch });
		expect(gate().paths.find((p) => p.id === "api")?.state).toBe("failed");
	}
	f.issue(f.good(now));
	const bytes = readFileSync(f.record, "utf8");
	for (const invalid of [
		"{}",
		bytes.replace("{", '{"scope":"wrong",'),
		"private-address",
		" ".repeat(18000),
	]) {
		writeFileSync(f.record, invalid);
		expect(gate().paths.find((p) => p.id === "api")?.state).toBe("failed");
		expect(JSON.stringify(gate())).not.toContain("private-address");
	}
	f.issue(f.good(now));
	chmodSync(f.record, 0o666);
	expect(gate().paths.find((p) => p.id === "api")?.state).toBe("failed");
});

async function checkLines(
	root: string,
	url: string,
	token: string,
	report: RelayReport,
	outputs: string[],
) {
	if (!report.dispatch.allowed) {
		for (const mode of ["default", "ndjson"] as const) {
			const line = await doctor(root, url, token, mode);
			expect(line.code).toBe(1);
			expect(line.out.trim().split("\n")).toHaveLength(1);
			expect(JSON.parse(line.out)).toEqual(report);
			outputs.push(line.out, line.err);
		}
	}
}

test("serves one sanitized operator projection, leaves state unchanged and refuses stale console dispatch", async () => {
	using f = hostFixture();
	await using db = await withDb();
	const repos = createRepos(db.db);
	const deps = await depsFor(repos, new FakeProvider());
	const api = new ExternalApi();
	const token = "operator-only-secret";
	const { logger, lines } = makeRecordingLogger();
	const now = Date.now();
	const gate = rehearsalStatus(f.config, () => now);
	const worker = new RemoteWorker(f.direct, repos, deps.broker, api);
	const development = startServer(
		{ ...deps, rehearsal: gate, remoteWorker: worker },
		{ transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 }, logger },
	);
	try {
		const response = await fetch(`${tcpUrl(development)}/instance`, {
			headers: { authorization: "Bearer unchecked" },
		});
		expect(await response.json()).not.toHaveProperty("relay");
	} finally {
		await development.stop();
	}
	const server = startServer(
		{ ...deps, rehearsal: gate, remoteWorker: worker },
		{
			transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
			logger,
			auth: publicReadAuth(bearerAuth(token)),
		},
	);
	const url = tcpUrl(server);
	const headers = { authorization: `Bearer ${token}` };
	const facts = async () => (await fetch(`${url}/instance`, { headers })).json();
	try {
		expect(await (await fetch(`${url}/instance`)).json()).not.toHaveProperty("relay");
		const outputs: string[] = [];
		const initial: RelayReport = (await facts()).relay;
		const firstRead = await doctor(f.root, url, token);
		expect(firstRead.code).toBe(1);
		expect(JSON.parse(firstRead.out).data).toEqual(initial);
		for (const id of ["fixture", "callback"])
			expect(initial.paths.find((row) => row.id === id)).toMatchObject({
				state: id === "callback" ? "unverified" : "unconfigured",
				scope: "Node 7",
			});
		outputs.push(firstRead.out, firstRead.err);
		for (const evidence of [
			{},
			{ ...f.good(now), fixture: undefined },
			{ ...f.good(now), api: { at: now, result: "identity", lastSuccess: now - 2 } },
			f.good(now),
		]) {
			f.issue(evidence);
			const before = readFileSync(f.record);
			const result = await facts();
			const report: RelayReport = result.relay;
			expect(safeRelayReport(report)).toEqual(report);
			expect(report.dispatch.allowed).toBe(false);
			const json = await doctor(f.root, url, token);
			const human = await doctor(f.root, url, token, "pretty");
			expect(json.code).toBe(report.dispatch.allowed ? 0 : 1);
			expect(human.code).toBe(json.code);
			await checkLines(f.root, url, token, report, outputs);
			expect(JSON.parse(json.out)).toMatchObject({
				command: "doctor relay",
				type: "result",
				data: report,
			});
			for (const p of report.paths)
				for (const field of [p.name, p.state, p.check, p.scope, p.reason, p.action])
					expect(human.out).toContain(field);
			outputs.push(json.out, human.out, json.err, human.err);
			expect(readFileSync(f.record)).toEqual(before);
			expect(await repos.runs.pendingWorker()).toBeUndefined();
			expect(api.created + api.removed).toBe(0);
		}
		expect((await facts()).remoteFixture).toBeUndefined();
		const response = await fetch(`${url}/runs`, {
			method: "POST",
			headers: { ...headers, "content-type": "application/json" },
			body: JSON.stringify({ placement: "kubernetes", runId: worker.id }),
		});
		expect(response.status).toBe(400);
		expect(await repos.runs.get(worker.id)).toBeFalsy();
		expect(api.created).toBe(0);
		const denied = await doctor(f.root, url, "denied");
		expect(denied.code).toBe(4);
		outputs.push(denied.out, denied.err, JSON.stringify(lines));
		for (const marker of [
			f.root,
			token,
			f.link.peer,
			f.link.apiIp,
			f.config.apiKey,
			f.config.diagnosticKey,
			f.link.contract.runId,
			url,
		])
			expect(outputs.join(" ")).not.toContain(marker);
	} finally {
		await server.stop();
	}
	const unavailable = await doctor(f.root, url, token);
	expect(unavailable.code).toBe(3);
	expect(unavailable.out).not.toContain(url);
	expect(unavailable.out).toContain("permission unknown");
}, 20000);

test("configured node remains visible before issuance and on rejected evidence", () => {
	using f = hostFixture();
	const now = Date.now();
	const link = { ...f.link, node: 42 };
	const gate = rehearsalStatus(relayConfig({ ...f.profile, link }, f.profilePath), () => now);
	const check = (state: string) => {
		const report = gate();
		expect(safeRelayReport(report, now)).toEqual(report);
		expect(report.dispatch.allowed).toBe(false);
		for (const id of ["fixture", "callback"])
			expect(report.paths.find((row) => row.id === id)).toMatchObject({
				scope: "Node 42",
				state: id === "callback" ? "unverified" : state,
				checkedAt: null,
				lastSuccess: null,
				freshUntil: null,
			});
		expect(report.paths.find((row) => row.id === "cloud")?.scope).toBe("Account");
		expect(report.paths.find((row) => row.id === "relay")?.scope).toBe("Relay profile");
	};
	check("unconfigured");
	f.issue(f.good(now)); // Evidence for node 7 cannot override the configured node.
	check("failed");
	writeFileSync(f.record, "{");
	check("failed");
	const future = { at: now + 1, result: "healthy" };
	f.issue({ ...f.good(now), preflight: future, fixture: future, callback: future }, link);
	check("failed");
});

test("direct permission must fit the original 30-second window in the console and doctor", async () => {
	using f = hostFixture();
	const now = Date.now();
	const direct = basicReport("direct", false, true, now);
	expect(direct.dispatch.validUntil).toBe(now + 30000);
	expect(safeRelayReport(direct, now + 29999)).toEqual(direct);
	expect(safeRelayReport(direct, now + 30000)).toBeUndefined();
	direct.dispatch.validUntil = now + 30001;
	expect(safeRelayReport(direct, now)).toBeUndefined();
	direct.asOf = now - 60000;
	direct.dispatch.validUntil = now + 60000;
	await expectDoctorRefusal(
		f.root,
		JSON.stringify({
			runtime: "local",
			authMode: "token",
			remoteFixture: "run_0123456789ab",
			relay: direct,
		}),
	);
});

test("doctor reports only the rejected token source and distinguishes an absent token", async () => {
	using f = hostFixture();
	const config = join(f.root, "private-client.json");
	const sent: (string | null)[] = [];
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(req) {
			sent.push(req.headers.get("authorization"));
			return new Response("private-body", { status: sent.length === 1 ? 401 : 403 });
		},
	});
	try {
		const url = server.url.origin;
		writeFileSync(config, JSON.stringify({ baseUrl: url, token: "private-saved" }), {
			mode: 0o600,
		});
		const env = await doctor(f.root, url, "private-exported");
		const file = await doctor(f.root, url, "");
		writeFileSync(config, JSON.stringify({ baseUrl: url }));
		const missing = await doctor(f.root, url, "");
		expect(sent).toEqual(["Bearer private-exported", "Bearer private-saved"]);
		for (const [result, hint] of [
			[env, "WARREN_API_TOKEN"],
			[file, "client config file"],
			[missing, "No operator token"],
		] as const) {
			expect(result.code).toBe(4);
			expect(result.err).toContain(hint);
			expect(result.out).toContain(hint);
			expect(result.out).toContain("permission unknown");
			for (const marker of ["private-", url, f.root])
				expect(result.out + result.err).not.toContain(marker);
		}
		expect(file.err).not.toContain("WARREN_API_TOKEN");
		expect(missing.err).not.toContain("rejected");
	} finally {
		server.stop(true);
	}
}, 10000);

test("doctor refuses a direct grant with a healthy relay session", async () => {
	using f = hostFixture();
	const now = Date.now();
	const gate = rehearsalStatus(f.config, () => now);
	f.issue(f.good(now));
	const report = basicReport("direct", false, true, now);
	const session = gate().paths.find((p) => p.id === "relay");
	if (session?.state !== "healthy") throw Error("Expected healthy relay session");
	report.paths = report.paths.map((p) => (p.id === "relay" ? session : p));
	await expectDoctorRefusal(
		f.root,
		JSON.stringify({
			runtime: "local",
			authMode: "token",
			remoteFixture: "run_0123456789ab",
			relay: report,
		}),
		"healthy",
	);
});

test("doctor refuses conflicting dispatch fields before validating permission", async () => {
	using f = hostFixture();
	const open = basicReport("direct", false, true);
	const locked = basicReport("direct", false, false);
	const body = JSON.stringify({
		runtime: "local",
		authMode: "token",
		remoteFixture: "run_0123456789ab",
		relay: open,
	}).replace('"dispatch":', `"dispatch":${JSON.stringify(locked.dispatch)},"dispatch":`);
	await expectDoctorRefusal(f.root, body, "direct profile permits");
});

async function expectDoctorRefusal(root: string, body: string, omit?: string) {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(body) });
	try {
		const result = await doctor(root, server.url.origin, "test-only");
		expect(result.code).toBe(1);
		expect(result.out).toContain("permission unknown");
		if (omit) expect(result.out).not.toContain(omit);
	} finally {
		server.stop(true);
	}
}
