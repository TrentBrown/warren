import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

/**
 * warren#8: a production `EventsRepo` (built by `createRepos`, no injected
 * pattern) redacts this instance's env secret values. The env matcher is
 * memoized per process, so the check runs in a fresh subprocess whose env
 * carries the secret from the start.
 */

// Fabricated values. None is a real credential.
const ENV_SECRET = "opaque-subscription-credential-0123456789";
const NON_SECRET_VALUE = "plain-operator-label-0123456789";
const PR_URL = "https://github.com/o/r/pull/1";
const URL_PATH_SECRET = "https://hooks.example.invalid/notify/opaque-path-credential-42";

const SCRIPT = `
import { openDatabase } from ${JSON.stringify(resolve(import.meta.dir, "../client.ts"))};
import { createRepos } from ${JSON.stringify(resolve(import.meta.dir, "index.ts"))};
const db = await openDatabase({ path: ":memory:" });
const repos = createRepos(db);
await repos.agents.upsert({ name: "bot", renderedJson: {} });
const project = await repos.projects.create({
	gitUrl: "https://github.com/x/y.git",
	localPath: "/data/projects/x/y",
	defaultBranch: "main",
});
const run = await repos.runs.create({
	agentName: "bot",
	projectId: project.id,
	renderedAgentJson: {},
	prompt: "x",
	trigger: "manual",
});
await repos.events.append({
	runId: run.id,
	sandboxEventSeq: 1,
	ts: new Date(0).toISOString(),
	kind: "text",
	stream: "stdout",
	payload: { text: process.argv[1] },
});
const [row] = await repos.events.listByRun(run.id);
process.stdout.write(JSON.stringify(row?.payloadJson));
await db.close();
`;

describe("EventsRepo default env pattern (warren#8)", () => {
	test("createRepos redacts secret-named env values and keeps bare-origin hosts", async () => {
		const proc = Bun.spawn(
			[
				process.execPath,
				"-e",
				SCRIPT,
				`token=${ENV_SECRET} hook=${URL_PATH_SECRET} label=${NON_SECRET_VALUE} pr=${PR_URL}`,
			],
			{
				env: {
					...process.env,
					CLAUDE_CODE_OAUTH_TOKEN: ENV_SECRET,
					WARREN_TEST_NOTIFY_URL: URL_PATH_SECRET,
					GITHUB_SERVER_URL: "https://github.com",
					WARREN_TEST_OPERATOR_LABEL: NON_SECRET_VALUE,
				},
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const [stdout, stderr, code] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		expect(stderr).toBe("");
		expect(code).toBe(0);
		expect(JSON.parse(stdout)).toEqual({
			text: `token=[redacted] hook=[redacted] label=${NON_SECRET_VALUE} pr=${PR_URL}`,
		});
	});
});
