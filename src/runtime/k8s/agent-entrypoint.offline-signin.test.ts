import { describe, expect, test } from "bun:test";
import { OfflineSignIn } from "../../ui/src/claude-signin/offline-signin.ts";
import { type AgentEnvSource, runAgentEntrypoint } from "./agent-entrypoint.ts";

const env = { WARREN_AGENT_RUNTIME: "claude-code", WARREN_RUN_ID: "review-notes-1" };

function start(worker: OfflineSignIn, source: AgentEnvSource = env) {
	const touched: string[] = [];
	function forbidden(): never {
		touched.push("agent side effect");
		throw new Error("unexpected agent access");
	}
	let terminate: ((signal: string) => void) | undefined;
	const result = runAgentEntrypoint(
		{
			...source,
			get WARREN_PROMPT() {
				return forbidden();
			},
			get WARREN_API_TOKEN() {
				return forbidden();
			},
			get WARREN_API_URL() {
				return forbidden();
			},
		},
		{
			offlineSignIn: worker,
			registry: { get: forbidden },
			http: { get: forbidden },
			spawn: forbidden,
			log: forbidden,
			out: forbidden,
			get finalize() {
				return forbidden();
			},
			registerCancelSignal(handler) {
				terminate = handler;
			},
		},
	);
	return {
		stop() {
			if (!terminate) throw new Error("expected a registered handler");
			terminate("SIGTERM");
		},
		async expectStopped() {
			expect(await result).toBe(1);
			expect(touched).toEqual([]);
		},
	};
}

describe("runAgentEntrypoint with an offline worker", () => {
	test("rejects missing, wrong and unsupported entry identities before reading agent data", async () => {
		for (const source of [
			{},
			{ WARREN_RUN_ID: env.WARREN_RUN_ID },
			{ WARREN_AGENT_RUNTIME: env.WARREN_AGENT_RUNTIME },
			{ ...env, WARREN_RUN_ID: "different" },
			{ ...env, WARREN_AGENT_RUNTIME: "pi" },
		]) {
			const worker = new OfflineSignIn(1);
			await start(worker, source).expectStopped();
			expect(worker.phase).toEqual({ kind: "closed", from: "fresh", reason: "target" });
			await start(worker).expectStopped();
		}
	});

	test("holds before work through readiness, refuses concurrent claims and exits on signal", async () => {
		const worker = new OfflineSignIn(1);
		const run = start(worker);
		await start(worker).expectStopped();
		expect(worker.phase.kind).toBe("waiting");
		worker.request();
		const offer = worker.phase;
		if (offer.kind !== "confirm") throw new Error("expected confirmation");
		worker.confirm(offer);
		const launcher = worker.phase;
		if (launcher.kind !== "launcher") throw new Error("expected launcher");
		worker.reply(launcher, "authenticated-eligible-included-only");
		expect(worker.phase.kind).toBe("ready");
		run.stop();
		worker.reply(launcher, "authenticated-eligible-included-only");
		await run.expectStopped();
		expect(worker.phase).toEqual({ kind: "closed", from: "ready", reason: "cancelled" });
		await start(worker).expectStopped();
	});

	test("failed signal registration cancels the worker without reporting raw details", async () => {
		const worker = new OfflineSignIn(1);
		const messages: string[] = [];
		const code = await runAgentEntrypoint(env, {
			offlineSignIn: worker,
			registerCancelSignal() {
				throw new Error("untrusted");
			},
			log: (message) => messages.push(message),
			out: (line) => messages.push(line),
		});
		expect(code).toBe(1);
		expect(worker.phase).toEqual({ kind: "closed", from: "waiting", reason: "cancelled" });
		expect(messages).toEqual([]);
	});

	test("entrypoint timer releases an unattended worker without operator input", async () => {
		let now = 0;
		const worker = new OfflineSignIn(1, () => now);
		const run = start(worker);
		now = 60_000;
		await run.expectStopped();
		expect(worker.phase).toEqual({ kind: "closed", from: "waiting", reason: "timeout" });
	});

	test("loss or pod replacement ends the wait without finalize", async () => {
		for (const lost of [true, false]) {
			const worker = new OfflineSignIn(1);
			const run = start(worker);
			worker.request();
			worker.observe(lost ? null : { ...worker.target, uid: "different" });
			await run.expectStopped();
			expect(worker.phase).toEqual({
				kind: "closed",
				from: "confirm",
				reason: lost ? "lost" : "target",
			});
		}
	});
});
