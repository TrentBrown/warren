// Launched only by the offline adapter fixture. Its directory is disposable.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { scope } from "../../../../src/runtime/remote/profile.ts";
import { receiveDiagnostic } from "../../../../src/runtime/remote/relay/callback.ts";
import { effect } from "./fixture-custody.ts";
export async function serveFixture(entry: string) {
	const path = (file: string) => join(dirname(entry), file);
	const read = (file: string) => JSON.parse(readFileSync(path(file), "utf8"));
	const { data, ...request } = JSON.parse(await Bun.stdin.text());
	const { action } = request;
	const mode = read("mode");
	appendFileSync(path("actions"), `${action}\n`);
	if (process.argv.length !== 2 || process.env.WARREN_API_TOKEN) throw new Error();
	if (mode === `slow-${action}`) await Bun.sleep(400);
	const value = effect(path("recovery.db"), request, data?.phase, service);
	if (action === "release" && mode === "lost-release") request.challenge = crypto.randomUUID();
	function service() {
		if (
			action === "release" &&
			(data.scope !== request.prior ||
				scope(read("stage").primary.link) !== data.scope ||
				read("evidence").evidence.scope !== data.scope)
		)
			throw new Error("Bad release");
		if (action === "isolate" || action === "withdraw") rmSync(path("evidence"), { force: true });
		if (["hold", "isolate"].includes(action)) return confirmations(action, mode);
		return act();
	}
	function act() {
		if (action === "observe") {
			const facts = read("observation");
			facts.at = Date.now();
			if (mode === "drift" && existsSync(path("stage"))) facts.owners = [];
			if (mode === "unfenced") facts.previous.state = "same";
			return facts;
		}
		return mutate();
	}
	function mutate() {
		let value: unknown = true;
		if (action === "install") {
			writeFileSync(path("stage"), JSON.stringify(data), { mode: 0o600 });
		}
		if (action === "health") {
			value = {
				scope: scope(read("stage").primary.link),
				held: mode !== "lost",
				tunnel: true,
				console: true,
				database: true,
				service: true,
			};
		}
		if (action === "return") return response(read("stage").primary, data, mode);
		return publish(value);
	}
	function publish(value: unknown) {
		if (action === "publish") {
			writeFileSync(path("evidence"), JSON.stringify(data));
			if (mode === "late") request.deadline++;
		}

		if (action === "withdraw" && mode === "uncertain") value = false;
		return value;
	}
	if (action === "withdraw") {
		if (mode === "wrong") request.challenge = crypto.randomUUID();

		if (await disrupt(mode)) return;
	}
	console.log(JSON.stringify({ ...request, at: Date.now(), value }));
}

async function disrupt(mode: string) {
	if (mode === "noise") console.error("SENSITIVE_SENTINEL");
	if (mode === "fail") process.exit(23);
	if (mode === "wait") await Bun.sleep(3000);
	if (mode === "too-big" || mode === "malformed") {
		console.log(mode === "too-big" ? "x".repeat(65537) : "untrusted");
		return true;
	}
	return false;
}

function confirmations(action: string, mode: string) {
	if (action === "hold")
		return {
			intake: true,
			scheduler: true,
			launches: true,
			restart: true,
			backup: true,
			workspaces: true,
			idle: mode !== "busy",
		};
	return { isolated: true, withdrawn: true, localSafe: mode !== "uncertain" };
}

function response(
	profile: Parameters<typeof receiveDiagnostic>[0],
	data: { path: string; token: string },
	mode: string,
) {
	if (data.path !== "/diagnostic-return") throw new Error();
	const [nonce, proof] = data.token.split(".");
	const answer = receiveDiagnostic(profile, { nonce, proof });
	return {
		status: 200,
		validUtf8: true,
		text: JSON.stringify(mode === "bad-proof" ? { answer: "0".repeat(64) } : answer),
	};
}
