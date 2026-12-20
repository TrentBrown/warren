import { expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	RELAY_FRESHNESS_MS as freshness,
	RELAY_REASONS,
	type RelayReport,
	safeRelayReport,
} from "../../../src/core/wire.ts";
import { createRepos } from "../../../src/db/repos/index.ts";
import { withDb } from "../../../src/db/testing.ts";
import { FakeProvider } from "../../../src/runtime/fake/fake-provider.ts";
import { RemoteWorker } from "../../../src/runtime/remote/controller.ts";
import { relayConfig } from "../../../src/runtime/remote/profile.ts";
import { basicReport, RelayGate } from "../../../src/runtime/remote/relay/evidence.ts";
import { bearerAuth, publicReadAuth } from "../../../src/server/auth.ts";
import {
	depsFor,
	makeRecordingLogger,
	tcpUrl,
} from "../../../src/server/handlers/runs.test-helpers.ts";
import { startServer } from "../../../src/server/server.ts";
import { ExternalApi } from "../../synthetic-worker/test/external.ts";
import { hostFixture } from "./host-fixture.ts";

test("requires independent fresh evidence for admission and separates callback, cloud and transport", () => {
	using f = hostFixture();
	let now = Date.now();
	const gate = new RelayGate(f.config, () => now);
	const report = () => gate.report(false, false);
	const state = (key: string) => report().paths.find((p) => p.id === key);
	const pass = f.good(now);
	expect(state("relay")?.state).toBe("unconfigured");
	f.issue({ api: pass.api, relay: pass.relay });
	expect(state("api")?.state).toBe("healthy");
	expect(state("cloud")?.state).toBe("unconfigured");
	expect(state("callback")?.state).toBe("unverified");
	expect(report().dispatch.allowed).toBe(false);
	f.issue({ ...pass, preflight: undefined, fixture: pass.api });
	expect(state("fixture")).toMatchObject({ state: "healthy", scope: "Node 7", checkedAt: now });
	expect(state("callback")?.state).toBe("unverified");
	expect(report().dispatch.allowed).toBe(false);
	for (const check of Object.keys(pass)) {
		for (const replacement of [
			undefined,
			{ result: "healthy", at: now + 1 },
			{ result: "identity", at: now, lastSuccess: now - 1 },
			{ result: "lost", at: now },
		]) {
			f.issue({ ...pass, [check]: replacement });
			expect(() => gate.deadline()).toThrow("locked");
		}
	}
	f.issue({ ...pass, api: { result: "identity", at: now, lastSuccess: now - 1 } });
	expect(state("api")).toMatchObject({ state: "failed", lastSuccess: now - 1 });
	expect(state("relay")?.state).toBe("healthy");
	f.issue(pass);
	expect(gate.deadline()).toBe(now + freshness);
	expect(report().dispatch.allowed).toBe(true);
	now += freshness;
	expect(state("host")?.state).toBe("stale");
	expect(report().dispatch.allowed).toBe(false);
	f.issue(f.good(now));
	now++;
	const restart = new RelayGate(f.config, () => now);
	expect(restart.report(false, false).dispatch.allowed).toBe(false);
	for (const change of [{ cloud: true }, { access: "read" }, { expiresAt: now }]) {
		const config = relayConfig({ ...f.profile, link: { ...f.link, ...change } }, f.profilePath);
		f.issue({ ...f.good(now), cloud: { result: "failed", at: now } }, config.link);
		expect(new RelayGate(config, () => now).report(false, false).dispatch.allowed).toBe(
			change.cloud === true,
		);
	}
});

test("invalidates changed scope, unprotected, ambiguous or malformed evidence", () => {
	using f = hostFixture();
	const now = Date.now();
	const gate = new RelayGate(f.config, () => now);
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
		expect(() => gate.deadline()).toThrow();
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
		expect(() => gate.deadline()).toThrow();
		expect(JSON.stringify(gate.report(false, false))).not.toContain("private-address");
	}
	f.issue(f.good(now));
	chmodSync(f.record, 0o666);
	expect(() => gate.deadline()).toThrow();
});

async function doctor(
	root: string,
	url: string,
	token: string,
	mode: "json" | "ndjson" | "pretty" | "default" = "json",
) {
	const proc = Bun.spawn(
		[
			"bun",
			join(import.meta.dir, "../../../src/cli/main.ts"),
			"doctor",
			"relay",
			...(mode === "json" ? ["--json"] : mode === "default" ? [] : ["--output", mode]),
		],
		{
			cwd: root,
			env: {
				PATH: process.env.PATH,
				HOME: root,
				WARREN_CLIENT_CONFIG: join(root, "private-client.json"),
				WARREN_BASE_URL: url,
				WARREN_API_TOKEN: token,
			},
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const [code, out, err] = await Promise.all([
		proc.exited,
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	return { code, out, err };
}

async function checkLines(
	root: string,
	url: string,
	token: string,
	report: RelayReport,
	outputs: string[],
) {
	if (report.dispatch.allowed) {
		for (const mode of ["default", "ndjson"] as const) {
			const line = await doctor(root, url, token, mode);
			expect(line.code).toBe(0);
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
	const gate = new RelayGate(f.config, () => now);
	const worker = new RemoteWorker(f.config, repos, deps.broker, api, undefined, gate);
	const development = startServer(
		{ ...deps, remoteWorker: worker },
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
		{ ...deps, remoteWorker: worker },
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
		for (const id of ["preflight", "fixture", "callback"])
			expect(initial.paths.find((row) => row.id === id)).toMatchObject({
				state: "unconfigured",
				scope: "Node 7",
			});
		outputs.push(firstRead.out, firstRead.err);
		for (const evidence of [
			{},
			{ ...f.good(now), preflight: undefined },
			{ ...f.good(now), api: { at: now, result: "identity", lastSuccess: now - 2 } },
			f.good(now),
		]) {
			f.issue(evidence);
			const before = readFileSync(f.record);
			const result = await facts();
			const report: RelayReport = result.relay;
			expect(safeRelayReport(report)).toEqual(report);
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
		expect((await facts()).remoteFixture).toBe(worker.id);
		f.issue({});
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
			f.config.signingKey,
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

test("a positive relay decision requires consistent scope checks and lifespan", () => {
	using f = hostFixture();
	const now = Date.now();
	const gate = new RelayGate(f.config, () => now);
	f.issue(f.good(now));
	const report = gate.report(false, false);
	expect(safeRelayReport(report, now - 1)).toBeUndefined();
	expect(safeRelayReport(report, now)).toEqual(report);
	for (const patch of [
		{ state: "failed" },
		{ state: "stale" },
		{ checkedAt: now + 1 },
		{ freshUntil: now - 1 },
		{ lastSuccess: null },
	]) {
		const paths = report.paths.map((row) => (row.id === "api" ? { ...row, ...patch } : row));
		expect(safeRelayReport({ ...report, paths })).toBeUndefined();
	}
	expect(
		safeRelayReport({
			...report,
			dispatch: { ...report.dispatch, validUntil: now + freshness + 1 },
		}),
	).toBeUndefined();
});

test("only the selected node can qualify the worker return path", () => {
	using f = hostFixture();
	const now = Date.now();
	const gate = new RelayGate(f.config, () => now);
	f.issue(f.good(now));
	const report = gate.report(false, false);
	expect(safeRelayReport(report)).toEqual(report);
	for (const id of ["callback", "fixture", "preflight"])
		for (const scope of ["Relay profile", "Node 8", "Account"]) {
			const paths = report.paths.map((row) => (row.id === id ? { ...row, scope } : row));
			expect(safeRelayReport({ ...report, paths })).toBeUndefined();
		}
});

test("refuses contradictory reasons on optional return paths even with a qualified preflight", () => {
	using f = hostFixture();
	const now = Date.now();
	const gate = new RelayGate(f.config, () => now);
	const pass = f.good(now);
	for (const observation of [undefined, pass.api]) {
		f.issue({ ...pass, fixture: observation, callback: observation });
		const report = gate.report(false, false);
		expect(safeRelayReport(report)?.dispatch.allowed).toBe(true);
		for (const id of ["fixture", "callback"]) {
			const paths = report.paths.map((row) =>
				row.id === id ? { ...row, reason: RELAY_REASONS.identity } : row,
			);
			expect(safeRelayReport({ ...report, paths })).toBeUndefined();
		}
	}
});

test("ages diagnostic checks independently and rejects impossible histories", () => {
	using f = hostFixture();
	const now = Date.now();
	const config = relayConfig({ ...f.profile, link: { ...f.link, cloud: true } }, f.profilePath);
	const gate = new RelayGate(config, () => now);
	const pass = f.good(now);
	f.issue(
		{ ...pass, fixture: pass.api, cloud: { result: "failed", at: now, lastSuccess: now - 1 } },
		config.link,
	);
	const report = gate.report(false, false);
	expect(safeRelayReport(report, now)?.dispatch.allowed).toBe(true);
	for (const id of ["cloud", "fixture"]) {
		for (const lastSuccess of [now + 1, now + freshness]) {
			const paths = report.paths.map((row) => (row.id === id ? { ...row, lastSuccess } : row));
			expect(safeRelayReport({ ...report, paths }, now)).toBeUndefined();
		}
	}
	const paths = report.paths.map((row) =>
		row.id === "fixture"
			? {
					...row,
					checkedAt: now - freshness + 1,
					lastSuccess: now - freshness + 1,
					freshUntil: now + 1,
				}
			: row,
	);
	const next = safeRelayReport({ ...report, paths }, now + 2);
	expect(next?.dispatch.allowed).toBe(true);
	expect(next?.paths.find((row) => row.id === "fixture")?.state).toBe("stale");
	expect(paths.find((row) => row.id === "fixture")?.state).toBe("healthy");
});

test("configured node remains visible before issuance and on rejected evidence", () => {
	using f = hostFixture();
	const now = Date.now();
	const link = { ...f.link, node: 42 };
	const gate = new RelayGate(relayConfig({ ...f.profile, link }, f.profilePath), () => now);
	const check = (state: string) => {
		const report = gate.report(false, false);
		expect(safeRelayReport(report, now)).toEqual(report);
		expect(report.dispatch.allowed).toBe(false);
		for (const id of ["preflight", "fixture", "callback"])
			expect(report.paths.find((row) => row.id === id)).toMatchObject({
				scope: "Node 42",
				state,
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
	await expectDoctorRefusal(f.root, JSON.stringify({ relay: direct }));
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
	const gate = new RelayGate(f.config, () => now);
	f.issue(f.good(now));
	const report = basicReport("direct", false, true, now);
	const session = gate.report(false, false).paths.find((p) => p.id === "relay");
	if (session?.state !== "healthy") throw Error("Expected healthy relay session");
	report.paths = report.paths.map((p) => (p.id === "relay" ? session : p));
	await expectDoctorRefusal(f.root, JSON.stringify({ relay: report }), "healthy");
});

test("doctor refuses conflicting dispatch fields before validating permission", async () => {
	using f = hostFixture();
	const open = basicReport("direct", false, true);
	const locked = basicReport("direct", false, false);
	const body = JSON.stringify({ relay: open }).replace(
		'"dispatch":',
		`"dispatch":${JSON.stringify(locked.dispatch)},"dispatch":`,
	);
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

test("doctor refuses a callback failure marked stale after healthy admission checks", async () => {
	using f = hostFixture();
	let now = Date.now() - 10000;
	const gate = new RelayGate(f.config, () => now);
	const pass = f.good(now);
	now += 10000;
	f.issue(pass);
	const report = gate.report(false, false);
	expect(report.dispatch.allowed).toBe(true);
	f.issue({ ...pass, callback: { result: "failed", at: now - 1000, lastSuccess: now - 20000 } });
	const row = gate.report(false, false).paths.find((p) => p.id === "callback");
	if (row?.state !== "failed") throw Error("Expected callback failure");
	report.paths = report.paths.map((p) =>
		p.id === row.id ? { ...row, state: "stale", reason: RELAY_REASONS.stale } : p,
	);
	await expectDoctorRefusal(f.root, JSON.stringify({ relay: report }), "healthy");
});
