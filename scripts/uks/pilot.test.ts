import { expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Step, status, success } from "./mock-access.ts";
import { credentials, prepare, readProfile } from "./pilot/files.ts";
import { checkPilot, overlay } from "./pilot/overlay.ts";
import { profile, variables } from "./pilot/profile.ts";
import { main } from "./pilot.ts";
import { sample } from "./pilot-fixture.ts";

const names = [
	"upcloud-token",
	"ghcr-pat",
	"repo-pat",
	"postgres-password",
	"warren-api-token",
	"claude-oauth-token",
];
function fixture() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "pilot-sentinel-")));
	const source = join(root, "source.json"),
		kit = join(root, "kit"),
		secrets = join(root, "secrets");
	mkdirSync(secrets, { mode: 0o700 });
	const write = (path: string, value: string) => writeFileSync(path, value, { mode: 0o600 });
	write(source, JSON.stringify(sample));
	for (const name of names) write(join(secrets, name), `${name}-sentinel\n`);
	async function run(mode: string, steps: Step[] = []) {
		const messages: string[] = [];
		const log = (s: string) => messages.push(s);
		let calls = 0;
		const args = [mode, source, kit, ...(mode === "prepare" ? [] : [secrets])];
		const code = await main(
			args,
			async () => {
				const step = steps[calls++];
				if (!step) throw Error("unexpected-sentinel");
				return step();
			},
			{ log, error: log },
		);
		const output = messages.join("\n");
		expect(output).not.toMatch(/sentinel|8\.8\.8\.8|fixture|example\.invalid|aaaaaa/);
		return { code, output, calls };
	}
	return {
		root,
		source,
		kit,
		secrets,
		run,
		write,
		[Symbol.dispose]() {
			rmSync(root, { recursive: true, force: true });
		},
	};
}

test("reject placeholder, nonpublic and noncanonical IPs and unsafe or incomplete profiles", () => {
	for (const ip of [
		"0.1.2.3",
		"127.0.0.1",
		"10.1.2.3",
		"172.25.90.1",
		"192.168.1.1",
		"169.254.2.1",
		"192.0.0.9",
		"192.88.99.2",
		"100.64.1.1",
		"100.127.1.1",
		"192.0.2.10",
		"198.51.100.3",
		"203.0.113.9",
		"198.18.0.1",
		"198.19.0.1",
		"224.0.0.1",
		"255.255.255.255",
		"08.8.8.8",
		"1.2.3",
		"::1",
	]) {
		expect(profile.safeParse({ ...sample, operator: `${ip}/32` }).success).toBe(false);
	}
	const invalid: Record<string, unknown[]> = {
		operator: ["8.8.8.8/31", "8.8.8.8", "8.8.8.8/032"],
		subnet: ["10.1.2.1/24", "10.1.2.0/16", "172.32.1.0/24", "8.8.8.0/24"],
		owner: ["Repo", "name/org"],
		revision: ["main", "A".repeat(40)],
		registryUser: [" "],
		gitName: ["", "a\nb"],
		gitEmail: ["bad"],
		stopOwner: [""],
		name: ["-test", "1cluster"],
		maxSpendUsdCents: [0, 1.5],
		maxMinutes: [0, 1.2],
		backupReference: [""],
		restoreReference: [" "],
		stateDirectory: ["relative", "/../state", "/", "/a//b", "/a/./b", "/home/state\n"],
		inUse: [{ ...sample.inUse, cores: -1 }, { ...sample.inUse, routers: 1.5 }, {}],
		token: ["sentinel"],
	};
	for (const [field, values] of Object.entries(invalid))
		for (const value of values)
			expect(profile.safeParse({ ...sample, [field]: value }).success).toBe(false);
});

test("six private credentials are required independently, reject links and permissive files", () => {
	using f = fixture();
	for (const name of names) {
		const path = join(f.secrets, name);
		unlinkSync(path);
		expect(() => credentials(f.secrets)).toThrow();
		f.write(path, " \n");
		expect(() => credentials(f.secrets)).toThrow();
		f.write(path, "sentinel");
		chmodSync(path, 0o640);
		expect(() => credentials(f.secrets)).toThrow();
		unlinkSync(path);
		symlinkSync(f.source, path);
		expect(() => credentials(f.secrets)).toThrow();
		unlinkSync(path);
		f.write(path, "sentinel");
	}
	const linked = join(f.root, "alias");
	symlinkSync(f.secrets, linked);
	expect(() => credentials(linked)).toThrow();
	chmodSync(f.secrets, 0o755);
	expect(() => credentials(f.secrets)).toThrow();
	linkSync(f.source, join(f.root, "other"));
	expect(() => readProfile(f.source, f.kit)).toThrow();
	expect(() => prepare(sample, join(import.meta.dir, "kit"))).toThrow();
});

test("the project cap is checked independently of worker bounds", () => {
	const patch = JSON.parse(overlay(sample).patches[0]?.patch ?? "");
	const c = patch.spec.template.spec.containers[0];
	c.image = `ghcr.io/fixture/warren:${sample.revision}`;
	const cap = { name: "WARREN_K8S_MAX_PROJECT_CONCURRENCY", value: "3" };
	c.env.push(cap);
	checkPilot([patch], sample);
	cap.value = "4";
	expect(() => checkPilot([patch], sample)).toThrow("project cap");
});

const local = test.skipIf(!Bun.which("kubectl"));
local(
	"the Starter kit rejects stale files before check or probe can contact services",
	async () => {
		using f = fixture();
		expect(await f.run("prepare")).toMatchObject({ code: 0, calls: 0 });
		const vars = "terraform.tfvars.json";
		const data = JSON.parse(readFileSync(join(f.kit, vars), "utf8"));
		expect(data).toMatchObject({ zone: "us-chi1", cluster_plan: "dev-md" });
		expect(data.worker_groups).toEqual({
			workers: { plan: "STARTER-4xCPU-16GB", min: 2, initial: 2, max: 3 },
		});
		const failure = { code: 1, calls: 0, output: "Unverified: pilot kit and render." };
		for (const [file, from, to] of [
			[vars, "STARTER-4xCPU-16GB", "STARTER-4xCPU-8GB"],
			[vars, "STARTER-4xCPU-16GB", "CLOUDNATIVE-4xCPU-8GB"],
			[vars, '"max": 3', '"max": 4'],
			["operator.json", "mock-pilot", "older-pilot"],
			["kustomization.yaml", "warren-agent", "previous-agent"],
		] as const) {
			const path = join(f.kit, file);
			const original = readFileSync(path, "utf8");
			expect(original).toContain(from);
			f.write(path, original.replace(from, to));
			for (const mode of ["check", "probe"]) expect(await f.run(mode)).toEqual(failure);
			f.write(path, original);
		}
		expect(await f.run("check")).toMatchObject({ code: 0, calls: 0 });
	},
	20000,
);

local(
	"private prepare, drift, refusal of overwrite, local checks and opt-in probe",
	async () => {
		using f = fixture();
		expect(await f.run("prepare")).toMatchObject({ code: 0, calls: 0 });
		const files = readdirSync(f.kit).sort();
		expect(files).toEqual(["kustomization.yaml", "operator.json", "terraform.tfvars.json"]);
		const paths = files.map((name) => join(f.kit, name));
		for (const path of [f.kit, ...paths]) {
			const stat = statSync(path);
			expect(process.getuid?.()).toBe(stat.uid);
			expect(stat.mode & 0o7777).toBe(path === f.kit ? 0o700 : 0o600);
		}
		const record = (name: string) => JSON.parse(readFileSync(join(f.kit, name), "utf8"));
		expect(record("operator.json")).toEqual(sample);
		expect(record("terraform.tfvars.json")).toEqual(variables(sample));
		expect(record("kustomization.yaml")).toEqual(overlay(sample));
		const snapshot = () =>
			[f.source, ...paths, ...names.map((name) => join(f.secrets, name))].map((path) => [
				statSync(path).mtimeMs,
				readFileSync(path, "utf8"),
			]);
		const before = snapshot();
		expect((await f.run("prepare")).code).toBe(1);
		expect(await f.run("check")).toMatchObject({
			code: 0,
			calls: 0,
			output: expect.stringContaining("external access unverified"),
		});
		expect(await f.run("probe", success())).toMatchObject({
			code: 0,
			calls: 12,
			output: expect.stringContaining("Server manifest public"),
		});
		const unknown = success();
		unknown[4] = () => status(503);
		expect(await f.run("probe", unknown)).toEqual({
			code: 1,
			calls: 5,
			output: "Unverified: anonymous access for warren.",
		});
		expect(snapshot()).toEqual(before);
		for (const path of paths) {
			const old = readFileSync(path, "utf8");
			f.write(path, "sentinel");
			expect(await f.run("probe")).toMatchObject({ code: 1, calls: 0 });
			f.write(path, old);
		}
		unlinkSync(join(f.secrets, names[0] ?? ""));
		expect(await f.run("probe")).toEqual({
			code: 1,
			calls: 0,
			output: "Unverified: credential files.",
		});
		unlinkSync(join(f.kit, "operator.json"));
		expect((await f.run("check")).output).toContain("pilot kit");
	},
	20000,
);

test("missing renderer and invalid inputs have safe CLI diagnostics, no partial kit", () => {
	using f = fixture();
	function invoke(mode: string) {
		const r = Bun.spawnSync(
			[process.execPath, "--no-env-file", join(import.meta.dir, "pilot.ts"), mode, f.source, f.kit],
			{ env: { PATH: f.root, HOME: f.root }, cwd: f.root },
		);
		expect(r.exitCode).not.toBe(0);
		expect(existsSync(f.kit)).toBe(false);
		expect(r.stdout.toString()).toBe("");
		expect(r.stderr.toString()).not.toMatch(/sentinel|mock-pilot/);
		return r.stderr.toString();
	}
	expect(invoke("prepare")).toContain("render");
	expect(invoke("probe")).toContain("Use prepare");
	f.write(f.source, "sentinel");
	expect(invoke("prepare")).toContain("operator profile");
});

local("the generated record cannot stand in for the original input", async () => {
	using f = fixture();
	prepare(sample, f.kit);
	for (const mode of ["check", "probe"]) {
		let calls = 0;
		const result = await main(
			[mode, join(f.kit, "operator.json"), f.kit, f.secrets],
			async () => {
				calls++;
				throw Error("unexpected");
			},
			{ log: () => {}, error: () => {} },
		);
		expect([result, calls]).toEqual([1, 0]);
	}
});

test("parent traversal cannot hide a symlink in any private path", () => {
	using f = fixture();
	const alias = join(f.root, "alias");
	symlinkSync(tmpdir(), alias);
	expect(() => credentials(`${alias}/../secrets`)).toThrow();
	expect(() => readProfile(`${alias}/../source.json`, f.kit)).toThrow();
});

local("Git author and canonical private state path survive preparation", () => {
	using f = fixture();
	const input = {
		...sample,
		gitName: "Zoë O'Brien",
		gitEmail: "operator@localhost",
		stateDirectory: "/home/operator/.local/state/Warren Pilot",
	};
	f.write(f.source, JSON.stringify(input));
	const parsed = readProfile(f.source, f.kit);
	prepare(parsed, f.kit);
	expect(JSON.parse(readFileSync(join(f.kit, "operator.json"), "utf8"))).toEqual(input);
	expect(readFileSync(join(f.kit, "kustomization.yaml"), "utf8")).toContain(input.gitName);
});

test("credential directory with spaces works with the helper under a fake kubectl", () => {
	using f = fixture();
	const secrets = join(f.root, "pilot [private] inputs");
	renameSync(f.secrets, secrets);
	f.write(join(secrets, "postgres-password"), "a/b#c%d:e@f?g\n");
	f.write(join(secrets, "warren-api-token"), "warren-sentinel\r\n");
	expect(credentials(secrets).registry).toBe("ghcr-pat-sentinel");
	// No Kubernetes binaries in PATH. The fake consumes pipes but never stores arguments.
	for (const tool of ["dirname", "cat", "tr", "jq"]) {
		const path = Bun.which(tool);
		if (!path) throw Error(tool);
		symlinkSync(path, join(f.root, tool));
	}
	writeFileSync(
		join(f.root, "kubectl"),
		`#!/bin/bash
if [[ "$*" == *"generic postgres-credentials "* ]]; then
  [[ "$*" == *" --from-literal=postgres-password=a/b#c%d:e@f?g "* ]] || exit 41
fi
if [[ "$*" == *"generic warren-secrets "* ]]; then
  [[ "$*" == *" --from-literal=warren-db-url=postgres://warren:a%2Fb%23c%25d%3Ae%40f%3Fg@postgres.warren.svc:5432/warren "* ]] || exit 42
  [[ "$*" == *" --from-literal=warren-api-token=warren-sentinel "* ]] || exit 43
fi
if [[ "$*" == *"apply -f -" ]]; then cat >/dev/null; fi
if [[ "$*" == *"rollout status deploy/warren"* ]]; then echo done; fi
`,
		{ mode: 0o700 },
	);
	const result = Bun.spawnSync(
		["/bin/bash", join(import.meta.dir, "../../deploy/upcloud/deploy.sh")],
		{
			env: {
				HOME: f.root,
				PATH: f.root,
				KUBECONFIG: "/dev/null",
				GHCR_USER: "fixture",
				WARREN_UKS_SECRETS: secrets,
			},
		},
	);
	expect(result.exitCode).toBe(0);
	expect(result.stdout.toString()).toBe("done\n");
	expect(result.stderr.toString()).toBe("");
});

test("token files accept one optional LF or CRLF and reject extra lines or whitespace", () => {
	using f = fixture();
	const token = join(f.secrets, "ghcr-pat");
	for (const ending of ["", "\n", "\r\n"]) {
		f.write(token, `fixture${ending}`);
		expect(credentials(f.secrets).registry).toBe("fixture");
	}
	for (const value of ["fixture\n\n", "fixture\r", " fixture", "fixture ", "f ix", "f\nix"]) {
		f.write(token, value);
		expect(() => credentials(f.secrets)).toThrow();
	}
});
