import { join } from "node:path";
import { startQuestionsServer } from "../../server/handlers/questions.test-helpers.ts";

/** Run the real CLI against the local fixture with no user configuration. */
export function invokeQuestions(base: string, args: string[]) {
	return invokeCli(base, ["questions", ...args, "--json"]);
}

export async function invokeCli(base: string, argv: string[]) {
	const main = join(import.meta.dir, "../main.ts");
	const proc = Bun.spawn(["bun", "--env-file=/dev/null", main, ...argv, "--url", base], {
		env: { PATH: process.env.PATH, WARREN_CLIENT_CONFIG: "/nonexistent/client.json" },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [code, out, err] = await Promise.all([
		proc.exited,
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	return { code, out, err };
}

export async function startWorkerFixture(projectId: string) {
	const server = await startQuestionsServer();
	await server.repos.projects.create({
		id: projectId,
		gitUrl: "https://example.org/fixture.git",
		localPath: "/fixture",
		defaultBranch: "main",
	});
	const run = await server.repos.runs.create({
		projectId,
		agentName: "fixture",
		prompt: "fixture",
		trigger: "cli",
		renderedAgentJson: {},
	});
	return { server, runId: run.id };
}
