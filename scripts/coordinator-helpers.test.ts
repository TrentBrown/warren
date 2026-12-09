/**
 * The coordinator skill's shell helpers (warren#32), run against stub
 * `warren` and `gatereeve` commands on PATH.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPTS = resolve(
	import.meta.dir,
	"../plugin-src/plugins/warren-coordinator/shared/skills/coordinator/scripts",
);
const dirs: string[] = [];

// Each case runs a real shell script that polls once a second; a loaded host
// can push one past Bun's 5 s default.
setDefaultTimeout(30_000);

function stubDir(name: string, body: string): string {
	const dir = mkdtempSync(join(tmpdir(), "coordinator-helpers-"));
	dirs.push(dir);
	writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
	chmodSync(join(dir, name), 0o755);
	return dir;
}

function run(script: string, args: string[], dir: string, env: Record<string, string> = {}) {
	const proc = Bun.spawnSync([join(SCRIPTS, script), ...args], {
		env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, STUB_DIR: dir, ...env },
	});
	return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const SPAWNED =
	'{"schema":"warren.cli/v1","type":"progress","command":"run","stage":"spawned","data":{"runId":"run_1"}}';

describe("dispatch.sh", () => {
	test("prints the spawned record, exits 0 and stops the CLI without cancelling", () => {
		const dir = stubDir(
			"warren",
			[
				'echo "$@" > "$STUB_DIR/args"',
				'case "$1" in cancel) touch "$STUB_DIR/cancelled";; esac',
				`echo '${SPAWNED}'`,
				"trap 'touch \"$STUB_DIR/stopped\"; exit 143' TERM",
				"while :; do sleep 0.2; done",
			].join("\n"),
		);
		const result = run(
			"dispatch.sh",
			["claude-code", "prj_1", "-p", "brief", "--parent", "crd_1"],
			dir,
		);
		expect(result.code).toBe(0);
		expect(result.out).toBe(`${SPAWNED}\n`);
		expect(readFileSync(join(dir, "args"), "utf8").trim()).toBe(
			"run claude-code prj_1 -p brief --parent crd_1 --json",
		);
		expect(existsSync(join(dir, "cancelled"))).toBe(false);
		expect(existsSync(join(dir, "stopped"))).toBe(true);
	});

	test("prints the CLI's own error record and exit code when it ends first", () => {
		const error =
			'{"schema":"warren.cli/v1","type":"error","command":"run","exitCode":1,"error":{"code":"not_found","message":"coordinator not found"}}';
		const dir = stubDir("warren", `echo '${error}'\nexit 1`);
		const result = run("dispatch.sh", ["claude-code", "prj_1", "-p", "b"], dir);
		expect(result.code).toBe(1);
		expect(result.out).toBe(`${error}\n`);
	});

	test("keeps a usage-error exit code", () => {
		const dir = stubDir("warren", `echo '{"type":"error","exitCode":2}'\nexit 2`);
		expect(run("dispatch.sh", ["x"], dir).code).toBe(2);
	});

	test("reports a CLI that ends with no output", () => {
		const dir = stubDir("warren", "exit 3");
		const result = run("dispatch.sh", ["x"], dir);
		expect(result.code).toBe(3);
		const record = JSON.parse(result.out);
		expect(record.error.code).toBe("dispatch_no_output");
		expect(record.exitCode).toBe(3);
	});

	test("reports the spawned record when the CLI exits right after spawning", () => {
		const dir = stubDir("warren", `echo '${SPAWNED}'\nexit 1`);
		const result = run("dispatch.sh", ["x"], dir);
		expect(result.code).toBe(0);
		expect(result.out).toBe(`${SPAWNED}\n`);
	});

	test("times out with its own error record when nothing is spawned", () => {
		const dir = stubDir("warren", "while :; do sleep 1; done");
		const result = run("dispatch.sh", ["x"], dir, { WARREN_DISPATCH_TIMEOUT: "1" });
		expect(result.code).toBe(1);
		const record = JSON.parse(result.out);
		expect(record).toMatchObject({ schema: "warren.cli/v1", type: "error", exitCode: 1 });
		expect(record.error.code).toBe("dispatch_timeout");
	});
});

describe("wait-workflow.sh", () => {
	const gatereeve = [
		'[ -n "$GR_FAIL" ] && exit 5',
		'echo "$@" > "$STUB_DIR/args"',
		'n=$(cat "$STUB_DIR/count" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$STUB_DIR/count"',
		'status="$GR_FIRST"; [ "$n" -ge 2 ] && [ -n "$GR_THEN" ] && status="$GR_THEN"',
		'printf \'{"workflowId":"%s","workflow":{"status":"%s"}}\\n\' "$3" "$status"',
	].join("\n");
	const fast = { WARREN_WORKFLOW_POLL: "1" };

	test("returns the status record when the status changes", () => {
		const dir = stubDir("gatereeve", gatereeve);
		const result = run("wait-workflow.sh", ["wf-1", "running", "30"], dir, {
			...fast,
			GR_FIRST: "running",
			GR_THEN: "recorded-ready-pr",
		});
		expect(result.code).toBe(0);
		expect(JSON.parse(result.out)).toEqual({
			workflowId: "wf-1",
			workflow: { status: "recorded-ready-pr" },
		});
	});

	test("returns on the first read when the last status is empty", () => {
		const dir = stubDir("gatereeve", gatereeve);
		const result = run("wait-workflow.sh", ["wf-1", ""], dir, { ...fast, GR_FIRST: "parked" });
		expect(JSON.parse(result.out).workflow.status).toBe("parked");
	});

	test("reports a timeout with the unchanged status", () => {
		const dir = stubDir("gatereeve", gatereeve);
		const result = run("wait-workflow.sh", ["wf-1", "running", "1"], dir, {
			...fast,
			GR_FIRST: "running",
		});
		expect(result.code).toBe(0);
		expect(JSON.parse(result.out)).toEqual({
			workflowId: "wf-1",
			status: "running",
			timedOut: true,
		});
	});

	test("passes status options after -- and always asks for --json", () => {
		const dir = stubDir("gatereeve", gatereeve);
		run("wait-workflow.sh", ["wf-1", "", "--", "--ledger-root", "/l"], dir, {
			...fast,
			GR_FIRST: "x",
		});
		expect(readFileSync(join(dir, "args"), "utf8").trim()).toBe(
			"warren status wf-1 --json --ledger-root /l",
		);
	});

	test("ends with gatereeve's exit code when it fails", () => {
		const dir = stubDir("gatereeve", gatereeve);
		const result = run("wait-workflow.sh", ["wf-1", "running"], dir, { ...fast, GR_FAIL: "1" });
		expect(result.code).toBe(5);
		expect(JSON.parse(result.out).error).toMatch(/exited with code 5/);
	});

	test("refuses a missing argument", () => {
		const dir = stubDir("gatereeve", gatereeve);
		expect(run("wait-workflow.sh", ["wf-1"], dir).code).toBe(2);
	});
});
