import { expect, test } from "bun:test";
import { probe } from "./pilot/probe.ts";
import { images } from "./pilot/profile.ts";
import { sample } from "./pilot-fixture.ts";

const access = { upcloud: "account-sentinel", registry: "registry-sentinel" };

import { account, anon, grant, limits, ok, type Step, status, success } from "./mock-access.ts";

async function simulate(changes: Record<number, Step> = {}) {
	const calls: { url: URL; init: RequestInit; auth: string | null }[] = [];
	const responses = success();
	const result = await probe(sample, access, async (url, init) => {
		const i = calls.length;
		calls.push({ url: new URL(url), init, auth: new Headers(init.headers).get("Authorization") });
		const step = changes[i] ?? responses[i];
		if (!step) throw Error("unexpected call");
		return step();
	});
	expect(JSON.stringify(result)).not.toContain("sentinel");
	return { result, calls };
}

test("probe checks the exact six limits and only the requested pull scopes and manifests", async () => {
	const { calls, result } = await simulate();
	expect(result).toEqual({ ok: true, server: "public" });
	expect(calls).toHaveLength(12);
	const basic = `Basic ${Buffer.from("operator:registry-sentinel").toString("base64")}`;
	const expected: (string | null)[][] = [
		["GET", "https://api.upcloud.com/1.3/account", "Bearer account-sentinel"],
	];
	for (const image of images) {
		const repo = `fixture/${image}`;
		const target = `https://ghcr.io/v2/${repo}/manifests/${sample.revision}`;
		const url =
			"https://ghcr.io/token?service=ghcr.io&scope=" +
			encodeURIComponent(`repository:${repo}:pull`);
		expected.push(
			["GET", url, basic],
			["HEAD", target, "Bearer private-sentinel"],
			["GET", url, null],
		);
		if (image !== "warren-agent") expected.push(["HEAD", target, "Bearer anonymous"]);
	}
	expect(calls.map((c) => [c.init.method, c.url.href, c.auth])).toEqual(expected);
	for (const { init } of calls) {
		expect(init.signal).toBeInstanceOf(AbortSignal);
		expect(init.redirect).toBe("error");
		expect(init.credentials).toBe("omit");
		expect(init.body).toBeUndefined();
	}
});

test("three 16 GiB workers need 49152 MiB free above declared usage", async () => {
	expect(sample.inUse.memory).toBeGreaterThan(0);
	for (const free of [24576, 49151, 49152]) {
		const memory = sample.inUse.memory + free;
		const { calls, result } = await simulate({ 0: () => account({ ...limits, memory }) });
		if (free === 49152) {
			expect(result.ok).toBe(true);
			expect(calls).toHaveLength(12);
		} else {
			expect(result).toEqual({ ok: false, stage: "UpCloud account and quota headroom" });
			expect(calls).toHaveLength(1);
		}
	}
});

test("quota headroom requires all dimensions, numeric limits and declared usage", async () => {
	for (const [key, value] of Object.entries(limits)) {
		for (const bad of [value - 1, undefined, null, String(value), value + 0.5]) {
			const { calls, result } = await simulate({ 0: () => account({ ...limits, [key]: bad }) });
			expect(calls).toHaveLength(1);
			expect(result).toEqual({ ok: false, stage: "UpCloud account and quota headroom" });
		}
	}
});

test("every request fails closed on timeout, redirect, unknown access and malformed success", async () => {
	for (let i = 0; i < success().length; i++) {
		for (const fail of [
			() => {
				throw Error("timeout-sentinel");
			},
			() => status(302),
			() => status(500),
			() => status(200),
		]) {
			const { calls, result } = await simulate({ [i]: fail });
			expect(result.ok).toBe(false);
			expect(calls).toHaveLength(i + 1);
		}
	}
	for (const i of [0, 1, 2, 5, 6, 8, 9]) {
		expect((await simulate({ [i]: () => status(401) })).result.ok).toBe(false);
	}
});

test("a public or restricted server is allowed, private workers always need a denial", async () => {
	expect((await simulate({ 4: () => status(403) })).result).toEqual({
		ok: true,
		server: "restricted",
	});
	expect((await simulate({ 4: () => status(404) })).result).toEqual({
		ok: false,
		stage: "anonymous access for warren",
	});
	expect((await simulate({ 7: anon, 8: ok, 9: grant, 10: ok, 11: anon, 12: ok })).result).toEqual({
		ok: false,
		stage: "anonymous access for warren-agent",
	});
	expect((await simulate({ 11: ok })).result).toEqual({
		ok: false,
		stage: "anonymous access for warren-workspace-init",
	});
	const changed = () =>
		new Response(null, { headers: { "docker-content-digest": `sha256:${"2".repeat(64)}` } });
	expect((await simulate({ 4: changed })).result.ok).toBe(false);
	expect(
		(
			await simulate({
				2: () => new Response(null, { headers: { "docker-content-digest": "sha256:short" } }),
			})
		).result.ok,
	).toBe(false);
});
