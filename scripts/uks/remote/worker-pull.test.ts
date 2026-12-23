import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { workerPod } from "../../../src/runtime/remote/pod.ts";
import {
	binding,
	loadProfile,
	scope,
	serviceLink,
	workerConfig,
} from "../../../src/runtime/remote/profile.ts";
import { RelayGate } from "../../../src/runtime/remote/relay/gate.ts";
import { serviceConfig } from "../../../src/runtime/remote/relay/service.ts";
import { workerOperations } from "../../../src/runtime/remote/relay/worker-api.ts";
import { ExternalApi } from "../../synthetic-worker/test/external.ts";
import { hostFixture } from "./host-fixture.ts";
import { parseRelay } from "./relay-input.ts";
import { render } from "./render.ts";
import { workerPolicy } from "./worker-policy.ts";

type Fixture = ReturnType<typeof hostFixture>;
const slots = ["worker-pull-a", "worker-pull-b"];
function profile(f: Fixture, contract: object) {
	return {
		mode: "relay-worker",
		link: { ...f.link, access: "worker", contract },
		apiKey: f.profile.apiKey,
		callbackKey: f.profile.callbackKey,
		signingKey: f.direct.signingKey,
	};
}
test("only a worker link can select a reserved name and common image parent", () => {
	using f = hostFixture();
	const c = f.link.contract;
	const selected = { ...c, pullSecret: slots[0] };
	for (const contract of [
		...[null, "", false, "relay-pull-a", "worker-pull-c", slots, { name: slots[0] }].map(
			(pullSecret) => ({ ...c, pullSecret }),
		),
		{ ...selected, auth: "unexpected" },
		{ ...selected, worker: c.worker.replace("example.invalid", "other.invalid") },
		{ ...selected, worker: c.worker.replace("/warren", "/other/warren") },
		{ ...selected, worker: c.worker.replace("synthetic", "other") },
		{ ...selected, worker: `${c.worker.split("@")[0]}:latest` },
		{ ...selected, worker: c.worker.slice(0, -64) + c.init.slice(-64) },
	]) {
		expect(() => workerPolicy(JSON.stringify(contract))).toThrow();
		expect(() => workerConfig(profile(f, contract), f.profilePath)).toThrow();
	}
	const duplicate = JSON.stringify(selected).replace("{", '{"pullSecret":"worker-pull-b",');
	expect(() => workerPolicy(duplicate)).toThrow();
	expect(() => render(JSON.stringify(selected))).toThrow();
	expect(serviceLink.safeParse({ ...f.link, contract: selected }).success).toBe(false);
	const relay = {
		contract: c,
		apiIp: f.link.apiIp,
		sshImage: `example.invalid/warren-forwarder@sha256:${"3".repeat(64)}`,
		tailImage: `example.invalid/warren-tailscale@sha256:${"4".repeat(64)}`,
	};
	expect(() => parseRelay(JSON.stringify(relay))).not.toThrow();
	expect(() => parseRelay(JSON.stringify({ ...relay, contract: selected }))).toThrow();
	for (const input of [
		{ ...f.direct, contract: selected },
		{ ...f.profile, link: { ...f.link, contract: selected } },
	]) {
		writeFileSync(f.profilePath, JSON.stringify(input));
		expect(() => loadProfile(f.profilePath, true)).toThrow();
	}
});

test("isolated service reconstructs exactly one named pull reference and no other Pod change", async () => {
	using f = hostFixture();
	const c = f.link.contract;
	const token = `wrs1.${c.runId}.${"0".repeat(64)}`;
	const baseline = workerPod(c, token).spec;
	if (!baseline) throw Error("baseline Pod missing");
	expect(baseline.imagePullSecrets).toBeUndefined();
	for (const name of slots) {
		const input = profile(f, { ...c, pullSecret: name });
		const service = serviceConfig(
			"api",
			JSON.stringify({
				role: "api",
				link: input.link,
				apiKey: input.apiKey,
				apiToken: f.direct.apiToken,
			}),
		);
		const api = new ExternalApi();
		const create = workerOperations(service.link, api);
		const request = { op: "create", token, deadline: Date.now() + 15000 };
		await expect(create({ ...request, pullSecret: name })).rejects.toThrow();
		await create(request);
		expect(api.current?.spec).toEqual({ ...baseline, imagePullSecrets: [{ name }] });
		expect(api.current?.spec?.initContainers?.[0]).toMatchObject({
			image: c.init,
			imagePullPolicy: "Always",
		});
		expect(api.current?.spec?.containers[0]).toMatchObject({
			image: c.worker,
			imagePullPolicy: "Always",
		});
	}
});

test("worker rotation invalidates grants, evidence and durable binding in both directions", () => {
	using f = hostFixture();
	const at = Date.now();
	const config = (pullSecret?: string) =>
		workerConfig(profile(f, { ...f.link.contract, pullSecret }), f.profilePath);
	const original = config();
	for (const name of slots) {
		const current = config(name);
		const gate = new RelayGate(current, () => at);
		const allowed = () => gate.report(false, false).dispatch.allowed;
		const grant = (hash: string) =>
			writeFileSync(
				`${f.profilePath}.grant`,
				JSON.stringify({
					scope: hash,
					runId: current.contract.runId,
					issuedAt: at,
					until: at + 30000,
				}),
				{ mode: 0o600 },
			);
		const checks = (hash: string) =>
			writeFileSync(f.record, JSON.stringify({ scope: hash, checks: f.good(at) }), { mode: 0o600 });
		const hash = scope(current.link);
		for (const prior of [original, config(slots.find((s) => s !== name))]) {
			const stale = scope(prior.link);
			expect(binding(prior)).not.toBe(binding(current));
			expect(stale).not.toBe(hash);
			checks(hash);
			grant(stale);
			expect(allowed()).toBe(false);
			checks(stale);
			grant(hash);
			expect(allowed()).toBe(false);
			checks(hash);
			expect(allowed()).toBe(true);
		}
	}
});

test("private worker changes only the hold Secret allowance and one Pod validation", () => {
	using f = hostFixture();
	const c = f.link.contract;
	const baseline = JSON.stringify(workerPolicy(JSON.stringify(c)));
	expect(baseline.match(/"secrets":"0"/g)).toHaveLength(3);
	for (const name of slots) {
		const plan = workerPolicy(JSON.stringify({ ...c, pullSecret: name }));
		const pulls = "object.spec.imagePullSecrets";
		const required = `has(${pulls}) && size(${pulls}) == 1 && ${pulls}[0].name == "${name}"`;
		const expected = baseline
			.replaceAll('"secrets":"0"', '"secrets":"1"')
			.replace(`!has(${pulls})`, JSON.stringify(required).slice(1, -1));
		expect(JSON.stringify(plan)).toBe(expected);
	}
	expect(JSON.stringify(workerPolicy(JSON.stringify(c)))).toBe(baseline);
});
