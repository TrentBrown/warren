import { execFile } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { inputJson, scope } from "../../../../src/runtime/remote/profile.ts";
import { SUPERVISION_MS } from "./custody.ts";
import type { Entry } from "./journal.ts";

type Action =
	| "withdraw"
	| "hold"
	| "retire"
	| "observe"
	| "install"
	| "health"
	| "return"
	| "publish"
	| "release"
	| "isolate"
	| "watch";
export type SitePaths = { root: string; bridge: string; primary: string; socket?: string };
export const host: SitePaths = {
	root: "/var/lib/warren-recovery",
	bridge: "/usr/local/libexec/warren-recovery-bridge",
	primary: "/var/lib/warren-recovery/primary/warren.db",
};

function trusted(path: string) {
	if (realpathSync(path) !== path) throw new Error("Untrusted executable");
	for (let at = path; ; at = dirname(at)) {
		const spec = lstatSync(at);
		if (
			spec.mode & 0o022 ||
			(spec.uid !== 0 && spec.uid !== process.getuid?.()) ||
			(at === path
				? !spec.isFile() || !(spec.mode & 0o111) || spec.nlink !== 1
				: !spec.isDirectory())
		)
			throw new Error("Untrusted executable");
		// Private disposable roots and the installed operator's owned roots are
		// trust anchors. The executable itself is never a directory anchor.
		if (at === "/" || (at !== path && (spec.mode & 0o077) === 0)) break;
	}
}

function invoke(path: string, input: string, timeout: number) {
	if (Buffer.byteLength(input) > 131072 || timeout <= 0) throw new Error("Invalid operation");
	return new Promise<string>((resolve, reject) => {
		const refuse = () => reject(new Error("Bridge unavailable"));
		const child = execFile(
			path,
			[],
			{
				cwd: "/",
				env: { PATH: "/usr/bin:/bin", LANG: "C" },
				timeout,
				killSignal: "SIGKILL",
				maxBuffer: 65536,
				encoding: "utf8",
				shell: false,
			},
			(error, out, err) => {
				clearTimeout(limit);
				if (error || err || out.includes("\uFFFD")) refuse();
				else resolve(out);
			},
		);
		const limit = setTimeout(() => {
			child.kill("SIGKILL");
			refuse();
		}, timeout);
		child.stdin?.on("error", refuse);
		child.stdin?.end(input);
	});
}

export async function request(
	paths: SitePaths,
	entry: Entry,
	action: Action,
	data: unknown = null,
) {
	trusted(paths.bridge);
	const started = performance.now();
	const now = Date.now();

	const drain = action === "isolate" ? entry.drainAt : null;
	const budget = action === "watch" ? SUPERVISION_MS : 8000;
	const deadline = drain ? drain + 8000 : Math.min(entry.until, now + budget);
	if (now < (drain ?? entry.high)) throw new Error("Clock reversed");
	const envelope = {
		generation: entry.generation,
		installation: entry.pins.identity.installation,
		prior: scope(entry.pins.previous),
		action,
		challenge: crypto.randomUUID(),
		deadline,
	};
	const result = await invoke(paths.bridge, JSON.stringify({ ...envelope, data }), deadline - now);
	const reply = z
		.strictObject({
			generation: z.literal(envelope.generation),
			installation: z.literal(envelope.installation),
			prior: z.literal(envelope.prior),
			action: z.literal(action),
			challenge: z.literal(envelope.challenge),
			deadline: z.literal(deadline),
			at: z.int().positive(),
			value: z.unknown(),
		})
		.parse(inputJson(result));
	const end = Date.now();
	if (reply.at < now || reply.at > end || end >= deadline) throw new Error("Invalid observation");
	return { ...reply, started, completed: end };
}
