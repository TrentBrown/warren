import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RuntimeAdmissionError } from "../../src/runtime/errors.ts";
import { renderError } from "../../src/server/errors.ts";

const root = join(import.meta.dir, "../..");
const wrapper = join(
	root,
	"plugin-src/plugins/warren-coordinator/shared/skills/coordinator/scripts/dispatch.sh",
);

// Exercise the CLI and the coordinator boundary, never a real Warren.
// Keep the request log independent of what the wrapper reports.
async function dispatch(ambiguous: boolean) {
	const busy = renderError(
		new RuntimeAdmissionError("project at capacity", {
			reason: "project_concurrency_exceeded",
			retryAfterSeconds: 30,
		}),
	);
	const calls: string[] = [];
	const accepted: string[] = [];
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(req) {
			const path = new URL(req.url).pathname;
			calls.push(`${req.method} ${path}`);
			if (path === "/healthz") return Response.json({ ok: true });
			if (req.method !== "POST" || path !== "/runs") return new Response(null, { status: 404 });
			if (!ambiguous)
				return Response.json(busy.envelope, { status: busy.status, headers: busy.headers });
			accepted.push("run_ack_lost");
			return Response.json(
				{ error: { code: "gateway_timeout", message: "acknowledgement lost" } },
				{ status: 504 },
			);
		},
	});
	const dir = mkdtempSync(join(tmpdir(), "uks-dispatch-"));
	try {
		const cli = join(dir, "warren");
		symlinkSync(join(root, "src/cli/main.ts"), cli);
		const args = ["claude-code", "prj_pilot", "-p", "test", "--parent", "crd_pilot"];
		// Warren #37 plans to replace the wrapper with the native detached CLI.
		const cmd = existsSync(wrapper)
			? [wrapper, ...args]
			: [cli, "run", "--detach", "--json", ...args];
		const child = Bun.spawn(cmd, {
			cwd: dir,
			env: {
				HOME: dir,
				TMPDIR: dir,
				PATH: `${dir}:${process.env.PATH}`,
				WARREN_BASE_URL: server.url.origin,
				WARREN_API_TOKEN: "fixture",
				WARREN_DISPATCH_TIMEOUT: "10",
			},
			stdout: "pipe",
			stderr: "pipe",
		});
		const [code, out] = await Promise.all([
			child.exited,
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
		]);
		expect(calls).toEqual(["GET /healthz", "POST /runs"]);
		expect(code).not.toBe(0);
		const record = JSON.parse(out);
		expect(record.type).toBe("error");
		expect(out).not.toContain("run_ack_lost");
		expect(accepted).toEqual(ambiguous ? ["run_ack_lost"] : []);
		return { record, busy };
	} finally {
		server.stop(true);
		rmSync(dir, { recursive: true, force: true });
	}
}

test("capacity 429 is reported once, with no automatic re-dispatch", async () => {
	const { busy, record } = await dispatch(false);
	expect(busy.status).toBe(429);
	expect(busy.envelope.error.code).toBe("runtime_admission_rejected");
	expect(busy.headers?.["Retry-After"]).toBe("30");
	expect(record.error.code).toBe("runtime_admission_rejected");
	expect(record).not.toHaveProperty("headers");
}, 20000);

test("acceptance followed by a lost acknowledgement does not dispatch twice", async () => {
	const { record } = await dispatch(true);
	expect(record.error.code).toBe(existsSync(wrapper) ? "gateway_timeout" : "dispatch_uncertain");
}, 20000);
