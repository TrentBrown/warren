import { expect, test } from "bun:test";
import { chmodSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lab } from "./lab.ts";

test.skipIf(process.platform !== "linux")(
	"operator entry point enforces private input, exact verbs and sanitized output",
	async () => {
		using f = lab();
		unlinkSync(f.path("recovery.db"));
		f.save("approval.json", f.pins);
		// Redirect only the path constants in this disposable child before main.
		const preload = f.path("preload.ts");
		writeFileSync(
			preload,
			`import {host} from ${JSON.stringify(join(import.meta.dir, "bridge.ts"))}; Object.assign(host,${JSON.stringify(f.site)});`,
		);
		const error = "Recovery unconfirmed. Keep dispatch locked and verify isolation.\n";
		async function cli(args: string[], exit: number, text = "", stderr = error) {
			const child = Bun.spawn(
				[
					process.execPath,
					"--no-env-file",
					"--preload",
					preload,
					join(import.meta.dir, "operator.ts"),
					...args,
				],
				{ stdout: "pipe", stderr: "pipe" },
			);
			expect(await child.exited).toBe(exit);
			expect(await new Response(child.stderr).text()).toBe(stderr);
			expect(await new Response(child.stdout).text()).toBe(text);
		}
		await cli(["unknown"], 2);
		await cli(["loss", "extra"], 2);
		chmodSync(f.path("approval.json"), 0o644);
		await cli(["arm"], 2);
		chmodSync(f.path("approval.json"), 0o600);
		await cli(["arm"], 0, "armed\n", "");
		f.save("registration", { generation: f.entry().generation, approved: f.pins });
		f.save("interlock", f.entry().generation);
		await cli(["arm"], 2);
		await cli(["watch"], 0, "guarded\n", "");
		await using api = await f.api();
		expect(api[Symbol.asyncDispose]).toBeFunction();
		await cli(["loss"], 0, "reconnected\n", "");
		await cli(["loss"], 1, "stopped\n", "");
		expect(f.entry().phase).toBe("stopped");
	},
	20000,
);
