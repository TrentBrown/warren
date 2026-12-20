import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { V1Deployment, V1NetworkPolicy } from "@kubernetes/client-node";
import { namespace } from "../../../src/runtime/remote/pod.ts";
import { testConfig, tlsFixture } from "../../synthetic-worker/test/external.ts";
import { relayManifest } from "./relay.ts";
import { relayClient } from "./relay-client.ts";
import { render } from "./render.ts";

const ns = "warren-fixture-relay";
const client = {
	apiIp: "10.128.0.1",
	callbackIp: "10.128.0.10",
	podIp: "192.168.1.8",
	peer: "100.70.1.8",
};
function input() {
	const { contract } = testConfig();
	const root = mkdtempSync(join(tmpdir(), "relay-"));
	try {
		contract.callbackIp = client.callbackIp;
		contract.callbackCa = tlsFixture(root).cert;
		return {
			contract,
			apiIp: client.apiIp,
			sshImage: `images.example/warren-forwarder@sha256:${"3".repeat(64)}`,
			tailImage: `images.example/warren-tailscale@sha256:${"4".repeat(64)}`,
		};
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}
function cli(script: string, data: string, ...args: string[]) {
	return Bun.spawnSync(
		[process.execPath, "--no-env-file", join(import.meta.dir, script), ...args],
		{ stdin: Buffer.from(data) },
	);
}

test("locked worker differs only by its single combined peer, with reciprocal callback ingress", () => {
	const config = input();
	const direct = render(JSON.stringify(config.contract));
	const result = relayManifest(JSON.stringify(config));
	const worker = { "warren.io/run-id": config.contract.runId };
	const relay = { ...worker, "app.kubernetes.io/name": "warren-transport" };
	const peer = (name: string, matchLabels: Record<string, string>) => ({
		namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": name } },
		podSelector: { matchLabels },
	});
	const ports = [{ protocol: "TCP", port: 8443 }];
	const policy = direct.items.find((o) => o.kind === "NetworkPolicy") as V1NetworkPolicy;
	expect(policy.spec?.egress).toEqual([
		{ to: [{ ipBlock: { cidr: `${client.callbackIp}/32` } }], ports },
	]);
	if (!policy.spec) throw new Error("missing worker policy");
	policy.spec.egress = [{ to: [peer(ns, relay)], ports }];
	expect(result.items.slice(0, direct.items.length)).toEqual(direct.items);
	const extra = result.items.slice(direct.items.length);
	expect(extra.map((o) => o.kind)).toEqual([
		"Namespace",
		"NetworkPolicy",
		"NetworkPolicy",
		"ServiceAccount",
		"Service",
		"ConfigMap",
		"Deployment",
	]);
	expect(extra[0]?.metadata).toEqual({
		name: ns,
		labels: { "pod-security.kubernetes.io/enforce": "restricted" },
	});
	for (const obj of extra.slice(1)) expect(obj.metadata).toMatchObject({ namespace: ns });
	expect(extra[1]).toMatchObject({
		spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"], ingress: [], egress: [] },
	});
	expect(extra[2]).toMatchObject({
		spec: {
			podSelector: { matchLabels: relay },
			policyTypes: ["Ingress"],
			ingress: [{ from: [peer(namespace, worker)], ports }],
		},
	});
	expect(extra[3]).toMatchObject({ automountServiceAccountToken: false });
	expect(extra[4]).toMatchObject({
		spec: { type: "ClusterIP", clusterIP: client.callbackIp, selector: relay, ports },
	});
	const deploy = extra[6] as V1Deployment;
	expect(deploy.spec?.template.metadata?.labels).toEqual(relay);
	expect(deploy.spec?.selector.matchLabels).toEqual(relay);
});

test("transport starts stopped and keeps its two identities, sockets and temporary state separate", () => {
	const config = input();
	const items = relayManifest(JSON.stringify(config)).items;
	const deploy = items.find((o) => o.kind === "Deployment") as V1Deployment;
	expect(deploy.spec).toMatchObject({ replicas: 0, strategy: { type: "Recreate" } });
	const pod = deploy.spec?.template.spec;
	if (!pod) throw new Error("no template");
	expect(pod).toMatchObject({
		serviceAccountName: "fixture-transport",
		automountServiceAccountToken: false,
		enableServiceLinks: false,
		securityContext: {
			runAsNonRoot: true,
			runAsUser: 1000,
			runAsGroup: 1000,
			seccompProfile: { type: "RuntimeDefault" },
		},
	});
	expect(pod.hostNetwork || pod.hostPID || pod.hostIPC).toBeFalsy();
	expect(pod.containers.map((c) => c.image)).toEqual([config.sshImage, config.tailImage]);
	for (const c of pod.containers) {
		expect(c.securityContext).toEqual({
			allowPrivilegeEscalation: false,
			readOnlyRootFilesystem: true,
			capabilities: { drop: ["ALL"] },
		});
		expect(c.resources?.limits).toBeDefined();
		expect(c.imagePullPolicy).toBe("Always");
	}
	const [ssh, tail] = pod.containers;
	expect(ssh?.env).toEqual([
		{ name: "API_SERVICE_IP", value: client.apiIp },
		{ name: "POD_IP", valueFrom: { fieldRef: { fieldPath: "status.podIP" } } },
	]);
	expect(ssh?.volumeMounts?.map((m) => m.name)).toEqual(["identity", "identity", "runtime"]);
	expect(tail?.volumeMounts?.map((m) => m.name)).toEqual(["tail-state", "tail-socket", "serve"]);
	expect(pod.volumes?.map((v) => v.name)).toEqual([
		"identity",
		"runtime",
		"tail-state",
		"tail-socket",
		"serve",
	]);
	expect(pod.volumes?.[2]?.emptyDir?.medium).toBe("Memory");
	expect(tail?.env?.map((v) => v.name)).toEqual([
		"HOME",
		"TS_USERSPACE",
		"TS_KUBE_SECRET",
		"TS_STATE_DIR",
		"TS_SOCKET",
		"TS_ACCEPT_DNS",
		"TS_AUTH_ONCE",
		"TS_AUTHKEY",
		"TS_SERVE_CONFIG",
	]);
	expect(tail?.env?.map((v) => v.value)).toEqual([
		"/tmp",
		"true",
		"",
		"/tmp/state",
		"/var/run/tailscale/tailscaled.sock",
		"false",
		"true",
		undefined,
		"/etc/serve/serve.json",
	]);
	expect(tail?.env?.find((v) => v.name === "TS_AUTHKEY")?.valueFrom).toEqual({
		secretKeyRef: { name: "relay-enrollment", key: "authkey" },
	});
	expect(items.find((o) => o.kind === "ConfigMap")).toMatchObject({
		immutable: true,
		data: { "serve.json": '{"TCP":{"2222":{"TCPForward":"127.0.0.1:2222"}}}' },
	});
});

test("only the stopped relay Pod template can select one local pull Secret", () => {
	const config = input();
	const original = relayManifest(JSON.stringify(config));
	const deployment = original.items.find((item) => item.kind === "Deployment") as V1Deployment;
	const pod = deployment.spec?.template.spec;
	if (!pod) throw new Error("missing relay template");
	expect(deployment.metadata?.namespace).toBe(ns);
	expect(deployment.spec?.replicas).toBe(0);
	expect(pod.imagePullSecrets).toBeUndefined();
	expect(original.items.some((item) => item.kind === "Secret")).toBe(false);
	const baseline = JSON.stringify(original);
	expect(baseline).not.toContain('"imagePullSecrets"');
	expect(baseline).not.toContain("relay-pull-");
	expect(baseline).toContain("!has(object.spec.imagePullSecrets)");
	for (const item of original.items.filter((o) => o.kind === "ServiceAccount"))
		expect(item).toMatchObject({ automountServiceAccountToken: false });

	for (const pullSecret of ["relay-pull-a", "relay-pull-b"]) {
		const result = cli("relay.ts", JSON.stringify({ ...config, pullSecret }));
		expect(result.exitCode).toBe(0);
		expect(result.stderr.length).toBe(0);
		// Compare the entire List, including both containers, volumes, accounts and worker policy.
		pod.imagePullSecrets = [{ name: pullSecret }];
		expect(JSON.parse(result.stdout.toString())).toEqual(original);
		expect(() => render(JSON.stringify({ ...config.contract, pullSecret }))).toThrow();
		expect(() => relayClient(JSON.stringify({ ...client, pullSecret }))).toThrow();
	}
});

test("relay CLI rejects extra grants, credential fields and mismatched image pins without echo", () => {
	const config = { ...input(), pullSecret: "relay-pull-a" };
	const raw = JSON.stringify(config);
	const invalid = [
		...[
			"",
			null,
			true,
			"relay-ssh",
			"relay-enrollment",
			"other/name",
			"relay-pull-a\n",
			["relay-pull-a", "relay-pull-b"],
			{ name: "relay-pull-a" },
		].map((pullSecret) => ({ pullSecret })),
		{ imagePullSecrets: [{ name: "other" }] },
		{ serviceAccountName: "default" },
		{ envFrom: [{ secretRef: { name: config.pullSecret } }] },
		{ volumes: [{ secret: { secretName: config.pullSecret } }] },
		{ ".dockerconfigjson": "rejected-marker" },
		{ contract: { ...config.contract, pullSecret: config.pullSecret } },
		{ sshImage: config.tailImage, tailImage: config.sshImage },
		{ tailImage: "images.example/warren-tailscale:latest" },
		{ sshImage: config.sshImage.replace("3".repeat(64), "4".repeat(64)) },
		{ tailImage: config.tailImage.replace("images.example", "other.example") },
		{ sshImage: config.sshImage.replace("images.example", "images.example/other") },
	];
	for (const data of [
		...invalid.map((patch) => JSON.stringify({ ...config, ...patch })),
		`{"pullSecret":"relay-pull-b",${raw.slice(1)}`,
		`{"pull\\u0053ecret":"relay-pull-b",${raw.slice(1)}`,
	]) {
		const rejected = cli("relay.ts", data);
		expect(rejected.exitCode).toBe(1);
		expect(rejected.stdout.length).toBe(0);
		expect(rejected.stderr.toString().trim()).toBe("Invalid public relay input or arguments");
	}
}, 30_000);

test("public configuration rejects ambiguous, private-profile and mutable input without output", () => {
	const r = input();
	for (const update of [
		{ apiIp: r.contract.callbackIp },
		{ apiIp: "100.64.2.1" },
		{ apiIp: "127.0.0.1" },
		{ apiToken: "hidden" },
		{ contract: { ...r.contract, cert: "hidden" } },
		{ sshImage: r.tailImage },
		{ tailImage: "example.org/warren-tailscale:latest" },
		{ sshImage: r.sshImage.replace("3".repeat(64), "1".repeat(64)) },
	]) {
		expect(() => relayManifest(JSON.stringify({ ...r, ...update }))).toThrow();
	}
	const source = JSON.stringify(r);
	expect(() => relayManifest(`{"apiIp":"10.0.0.8",${source.slice(1)}`)).toThrow();
	for (const [script, data] of [
		["relay.ts", source],
		["relay-client.ts", JSON.stringify(client)],
	] as const) {
		const ok = cli(script, data);
		expect(ok.exitCode).toBe(0);
		expect(JSON.parse(ok.stdout.toString())).toEqual(
			script === "relay.ts" ? relayManifest(data) : relayClient(data),
		);
		for (const bad of [
			cli(script, '{"token":"hidden"}'),
			cli(script, data, "--allow-one-verified-fixture"),
			cli(script, "{"),
		]) {
			expect(bad.exitCode).not.toBe(0);
			expect(bad.stdout.length).toBe(0);
			expect(bad.stderr.toString().trim()).toBe("Invalid public relay input or arguments");
		}
	}
});

test("operator argument vector pins both directions and never reads ambient config", () => {
	const argv = relayClient(JSON.stringify(client));
	expect(argv.slice(0, 7)).toEqual([
		"/usr/bin/ssh",
		"-F",
		"/dev/null",
		"-nNT",
		"-4",
		"-i",
		"/etc/warren-relay/client",
	]);
	expect(argv.slice(-7)).toEqual([
		"-p",
		"2222",
		"-L",
		"10.128.0.1:16443:10.128.0.1:443",
		"-R",
		"192.168.1.8:8443:10.128.0.10:8443",
		"relay@100.70.1.8",
	]);
	expect(argv.filter((a) => a === "-L" || a === "-R")).toEqual(["-L", "-R"]);
	for (const flag of [
		"IdentityAgent=none",
		"IdentitiesOnly=yes",
		"StrictHostKeyChecking=yes",
		"GlobalKnownHostsFile=none",
		"UserKnownHostsFile=/etc/warren-relay/known_hosts",
		"ExitOnForwardFailure=yes",
		"BatchMode=yes",
		"ServerAliveInterval=15",
		"ServerAliveCountMax=3",
	])
		expect(argv).toContain(flag);
	for (const update of [
		{ peer: "100.128.0.1" },
		{ peer: "100.63.255.1" },
		{ peer: "100.64.0.1\n" },
		{ peer: "-F" },
		{ podIp: "1.2.3.4" },
		{ podIp: client.callbackIp },
		{ podIp: client.apiIp },
		{ callbackIp: client.apiIp },
		{ key: "hidden" },
	]) {
		expect(() => relayClient(JSON.stringify({ ...client, ...update }))).toThrow();
	}
});

test("forwarder restricts sessions and fails before reading keys on bad endpoints", () => {
	const file = join(import.meta.dir, "../../../deploy/upcloud/relay/forwarder.sh");
	const lines = readFileSync(file, "utf8").split("\n");
	for (const rule of [
		"ListenAddress 127.0.0.1:2222",
		"AllowUsers relay",
		"AuthenticationMethods publickey",
		"MaxSessions 0",
		"AllowAgentForwarding no",
		"AllowStreamLocalForwarding no",
		"X11Forwarding no",
		"PermitTunnel no",
		"PermitTTY no",
		"ClientAliveInterval 15",
		"ClientAliveCountMax 3",
		"PermitOpen $API_SERVICE_IP:443",
		"PermitListen $POD_IP:8443",
	])
		expect(lines).toContain(rule);
	for (const invalid of [
		"",
		"10.0.0.01",
		"10.0.0.256",
		"100.64.0.1",
		"172.32.1.2",
		"10.0.0.5\n",
		"10.0.0.5 extra",
		client.apiIp,
	]) {
		const result = Bun.spawnSync(["sh", file], {
			env: { PATH: "/usr/bin:/bin", API_SERVICE_IP: client.apiIp, POD_IP: invalid },
		});
		expect(result.exitCode).not.toBe(0);
		expect(result.stderr.toString().trim()).toBe("Invalid relay addresses or arguments");
	}
});

test("the documented raw input rejects stale concatenated contracts and duplicate nested members", () => {
	const first = input();
	const next = input();
	const raw = JSON.stringify(first);
	const docs = readFileSync(join(import.meta.dir, "../../../docs/external-relay.md"), "utf8");
	expect(docs).toContain('bun --no-env-file scripts/uks/remote/relay.ts < "$PUBLIC_RELAY"');
	expect(docs).not.toContain("--slurpfile");
	for (const conflicting of [
		`${raw}\n${JSON.stringify(next)}`,
		raw.replace('"runId":', `"runId":"${next.contract.runId}","runId":`),
	]) {
		const result = cli("relay.ts", conflicting);
		expect(result.exitCode).toBe(1);
		expect(result.stdout.length).toBe(0);
		expect(result.stderr.toString().trim()).toBe("Invalid public relay input or arguments");
	}
});
