import { join } from "node:path";

/** Run the real CLI against the local fixture with no user configuration. */
export async function invokeQuestions(base: string, args: string[]) {
	const main = join(import.meta.dir, "../main.ts");
	const proc = Bun.spawn(
		["bun", "--env-file=/dev/null", main, "questions", ...args, "--url", base, "--json"],
		{
			env: { PATH: process.env.PATH, WARREN_CLIENT_CONFIG: "/nonexistent/client.json" },
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const [code, out, err] = await Promise.all([
		proc.exited,
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	return { code, out, err };
}
