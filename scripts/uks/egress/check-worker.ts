// Exercise the actual worker and proxy renderers together. No DNS or Kubernetes.
import assert from "node:assert/strict";
import { workerPod } from "../../../src/runtime/remote/pod.ts";
import { hostFixture } from "../remote/host-fixture.ts";
import { workerPolicy } from "../remote/worker-policy.ts";

using fixture = hostFixture();
const proxyIp = "10.0.0.10";
const contract = {
	...fixture.link.contract,
	pullSecret: "worker-pull-a" as const,
	interactive: { image: `example.invalid/warren-interactive@sha256:${"4".repeat(64)}`, proxyIp },
};
const pod = workerPod(contract, "control-sentinel");
const { prepare } = workerPolicy(JSON.stringify(contract));
const snapshot = {
	runId: contract.runId,
	issued: Math.floor(Date.now() / 1000),
	pins: {
		"api.anthropic.com": ["1.1.1.1"],
		"platform.claude.com": ["8.8.8.8"],
		"claude.ai": ["8.8.8.8"],
	},
};
const result = Bun.spawnSync(
	[
		"python3",
		"-IB",
		`${import.meta.dir}/prepare.py`,
		"render",
		`ghcr.io/example/warren-egress@sha256:${"a".repeat(64)}`,
		"proxy-pull-a",
	],
	{ stdin: Buffer.from(JSON.stringify(snapshot)) },
);
assert.equal(result.exitCode, 0, result.stderr.toString());
const { policies, pod: proxy } = JSON.parse(result.stdout.toString());
const [rule] = policies[1].spec.ingress;
const [peer] = rule.from;
assert.deepEqual(peer.namespaceSelector.matchLabels, {
	"kubernetes.io/metadata.name": pod.metadata?.namespace,
});
assert.deepEqual(peer.podSelector.matchLabels, pod.metadata?.labels);
assert.deepEqual(rule.ports, [{ protocol: "TCP", port: 3128 }]);
const network = prepare[3] as { spec: { egress: unknown[] } };
assert.deepEqual(network.spec.egress.at(-1), {
	to: [
		{
			namespaceSelector: {
				matchLabels: { "kubernetes.io/metadata.name": proxy.metadata.namespace },
			},
			podSelector: { matchLabels: proxy.metadata.labels },
		},
	],
	ports: rule.ports,
});
assert.equal(
	pod.spec?.initContainers?.[1]?.env?.find((e) => e.name === "HTTPS_PROXY")?.value,
	`http://${proxyIp}:3128`,
);
console.log("PASS worker source, proxy ingress, egress and interactive URL agree");
