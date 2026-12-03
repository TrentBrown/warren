// Focused checks for the UKS spike shell scripts in deploy/upcloud/
// (TrentBrown/warren#1). Each test runs a real script against stub `upctl`,
// `kubectl` or `docker` executables placed first on PATH, so no cloud account,
// cluster or Docker daemon is needed.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");
const SCRIPTS = join(REPO_ROOT, "deploy/upcloud");

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "upcloud-scripts-"));
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function stub(name: string, body: string): void {
	const path = join(dir, name);
	writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
	chmodSync(path, 0o755);
}

function run(script: string, args: string[], env: Record<string, string>) {
	const proc = Bun.spawnSync(["bash", join(SCRIPTS, script), ...args], {
		cwd: REPO_ROOT,
		env: { PATH: `${dir}:${process.env.PATH ?? ""}`, HOME: dir, ...env },
	});
	return {
		code: proc.exitCode,
		out: proc.stdout.toString(),
		err: proc.stderr.toString(),
	};
}

/** A stub `upctl` that answers each listing with the given JSON. */
function upctlStub(listings: { network: string; storage?: string; failNetwork?: boolean }): void {
	stub(
		"upctl",
		`case "$1 $2" in
  "server list") echo '{"servers":[{"hostname":"h1","plan":"P","zone":"z1","state":"started"}]}' ;;
  "storage list") echo '${listings.storage ?? '{"storages":null}'}' ;;
  "kubernetes list") echo '[]' ;;
  "load-balancer list") echo '[]' ;;
  "network list") ${listings.failNetwork ? "exit 1" : `echo '${listings.network}'`} ;;
  "account show") echo '{"credits":1}' ;;
  *) echo "unexpected upctl $*" >&2; exit 9 ;;
esac`,
	);
}

describe("deploy/upcloud scripts", () => {
	test("every script parses with bash -n", () => {
		const scripts = readdirSync(SCRIPTS).filter((f) => f.endsWith(".sh"));
		expect(scripts.length).toBeGreaterThanOrEqual(7);
		for (const script of scripts) {
			const proc = Bun.spawnSync(["bash", "-n", join(SCRIPTS, script)]);
			expect({ script, code: proc.exitCode }).toEqual({ script, code: 0 });
		}
	});
});

describe("inventory.sh", () => {
	test("lists private networks in every zone and prints (none) for empty listings", () => {
		upctlStub({
			network:
				'{"networks":[{"name":"n-chi","zone":"us-chi1","type":"private","ip_networks":[{"address":"172.24.20.0/24"}]},{"name":"pub","zone":"us-sjo1","type":"public","ip_networks":[]}]}',
		});
		const r = run("inventory.sh", [], { UPCLOUD_TOKEN: "x" });
		expect(r.code).toBe(0);
		expect(r.out).toContain("  n-chi us-chi1 172.24.20.0/24");
		expect(r.out).not.toContain("pub us-sjo1");
		expect(r.out).toMatch(/storages:\n {2}\(none\)/);
	});

	test("treats a null network list as empty", () => {
		upctlStub({ network: '{"networks":null}' });
		const r = run("inventory.sh", [], { UPCLOUD_TOKEN: "x" });
		expect(r.code).toBe(0);
		expect(r.out).toMatch(/private networks \(all zones\):\n {2}\(none\)/);
	});

	test("fails closed when a listing fails", () => {
		upctlStub({ network: "", failNetwork: true });
		const r = run("inventory.sh", [], { UPCLOUD_TOKEN: "x" });
		expect(r.code).not.toBe(0);
		expect(r.out).not.toContain("private networks");
	});

	test("fails closed on a malformed listing", () => {
		upctlStub({ network: '{"networks":"bad"}' });
		const r = run("inventory.sh", [], { UPCLOUD_TOKEN: "x" });
		expect(r.code).not.toBe(0);
	});
});

describe("kubeconfig selection", () => {
	test("deploy.sh defaults to ~/.kube/uks.yaml and refuses an unreadable kubeconfig", () => {
		const r = run("deploy.sh", [], { GHCR_USER: "u", WARREN_UKS_SECRETS: dir });
		expect(r.code).toBe(2);
		expect(r.err).toContain(`${dir}/.kube/uks.yaml`);
	});

	test("deploy.sh honors the caller's KUBECONFIG", () => {
		const r = run("deploy.sh", [], {
			GHCR_USER: "u",
			WARREN_UKS_SECRETS: dir,
			KUBECONFIG: join(dir, "custom.yaml"),
		});
		expect(r.code).toBe(2);
		expect(r.err).toContain(join(dir, "custom.yaml"));
	});

	test("density.sh uses the caller's KUBECONFIG", () => {
		const r = run("density.sh", ["p", "1", "1", "1Gi"], {
			KUBECONFIG: join(dir, "missing.yaml"),
			GHCR_OWNER: "o",
			IMAGE_TAG: "t",
		});
		expect(r.code).toBe(2);
		expect(r.err).toContain(join(dir, "missing.yaml"));
	});
});

describe("build-push.sh", () => {
	const env = () => ({ GHCR_OWNER: "o", IMAGE_TAG: "t", DOCKER: join(dir, "docker") });

	test("stops before pushing when the credential scan cannot run", () => {
		stub("docker", `echo "$*" >> "${dir}/calls"; [ "$1" = run ] && exit 1; exit 0`);
		const r = run("build-push.sh", [], env());
		expect(r.code).toBe(4);
		expect(r.err).toContain("credential scan");
		const calls = readFileSync(join(dir, "calls"), "utf8");
		expect(calls).toContain("run --rm --user 0");
		expect(calls).not.toContain("push");
	});

	test("stops before pushing when the scan finds a credential file", () => {
		stub(
			"docker",
			`echo "$*" >> "${dir}/calls"; [ "$1" = run ] && { echo /app/.env; exit 0; }; exit 0`,
		);
		const r = run("build-push.sh", [], env());
		expect(r.code).toBe(3);
		expect(readFileSync(join(dir, "calls"), "utf8")).not.toContain("push");
	});

	test("pushes, then removes the local image, after a clean scan", () => {
		stub("docker", `echo "$*" >> "${dir}/calls"; exit 0`);
		const r = run("build-push.sh", [], env());
		expect(r.code).toBe(0);
		const calls = readFileSync(join(dir, "calls"), "utf8");
		expect(calls).toContain("push ghcr.io/o/warren-agent:t");
		expect(calls.indexOf("push ghcr.io/o/warren:t")).toBeLessThan(
			calls.indexOf("rmi ghcr.io/o/warren:t"),
		);
	});
});
