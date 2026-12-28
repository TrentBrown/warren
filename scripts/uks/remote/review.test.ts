import { expect, test } from "bun:test";
import { workerPod } from "../../../src/runtime/remote/pod.ts";
import { binding, scope, serviceLink, workerConfig } from "../../../src/runtime/remote/profile.ts";
import { hostFixture } from "./host-fixture.ts";
import { workerPolicy } from "./worker-policy.ts";

if (process.platform === "linux") {
	test("exercise private review transport, native sign-in and failure handling offline", () => {
		const proof = Bun.spawnSync(["python3", "-IB", "scripts/uks/review/test_review.py"], {
			timeout: 25000,
		});
		if (proof.exitCode !== 0) throw Error(proof.stderr.toString());
		expect(proof.stdout.length).toBe(0);
	}, 30000);
}

const proxyIp = "10.0.0.10";
const image = `example.invalid/warren-review@sha256:${"4".repeat(64)}`;
const review = { image, proxyIp, packetSha256: "b".repeat(64) };
const interactive = { image: image.replace("-review", "-interactive"), proxyIp };

test("only a private relay worker can bind one review to its grant", () => {
	using f = hostFixture();
	const c = { ...f.link.contract, pullSecret: "worker-pull-a", review };
	const make = (contract: object) =>
		workerConfig(
			{
				mode: "relay-worker",
				link: { ...f.link, access: "worker", contract },
				apiKey: f.profile.apiKey,
				callbackKey: f.profile.callbackKey,
				signingKey: f.direct.signingKey,
			},
			f.profilePath,
		);
	expect(serviceLink.safeParse({ ...f.link, contract: c }).success).toBe(false);
	const approved = make(c);
	for (const change of [
		{ packetSha256: "a".repeat(64) },
		{ proxyIp: "10.0.0.11" },
		{ image: `${image.slice(0, -1)}5` },
	]) {
		const next = make({ ...c, review: { ...review, ...change } });
		expect(binding(next)).not.toBe(binding(approved));
		expect(scope(next.link)).not.toBe(scope(approved.link));
	}
	for (const other of [
		{ ...c, interactive },
		{ ...f.link.contract, review },
		{ ...c, review: null },
		...[
			{ packetSha256: "" },
			{ packetSha256: "A".repeat(64) },
			{ prompt: "private" },
			{ image: interactive.image },
			{ image: image.replace("example", "different") },
			{ image: image.slice(0, -64) + c.worker.slice(-64) },
			...[f.link.apiIp, f.link.podIp, f.link.peer, c.callbackIp, "127.0.0.1"].map((proxyIp) => ({
				proxyIp,
			})),
		].map((change) => ({ ...c, review: { ...review, ...change } })),
	]) {
		expect(() => make(other)).toThrow();
	}
});

test("review reuses the isolated memory and exact interactive egress with a pinned command", () => {
	using f = hostFixture();
	const c = { ...f.link.contract, pullSecret: "worker-pull-b" as const };
	const before = workerPod({ ...c, interactive }, "sentinel");
	const pod = workerPod({ ...c, review }, "sentinel");
	const stage = before.spec?.initContainers?.[1];
	if (!stage?.env) throw Error("Expected interactive stage");
	stage.name = "review";
	stage.image = image;
	stage.command = ["/usr/local/bin/python3", "-IB", "/opt/review.py", "wait"];
	stage.env.push({ name: "TASK_SHA256", value: review.packetSha256 });
	expect(pod).toEqual(before);
	expect(pod.spec?.activeDeadlineSeconds).toBe(600);
	expect(pod.spec?.automountServiceAccountToken).toBe(false);
	const policy = workerPolicy(JSON.stringify({ ...c, review }));
	const reference = workerPolicy(JSON.stringify({ ...c, interactive }));
	const admission = JSON.stringify(policy.prepare[4]);
	for (const s of [
		image,
		review.packetSha256,
		"/opt/review.py",
		"dyn(object.spec.initContainers[1])",
		"Memory",
		"256Mi",
	])
		expect(admission).toContain(s);
	if (!policy.prepare[4]) throw Error("Missing admission");
	reference.prepare[4] = policy.prepare[4];
	expect(policy).toEqual(reference);
});
