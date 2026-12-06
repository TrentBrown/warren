/**
 * The documented rollback for a completed pass (warren#18, design review
 * F-001): a selective restore of the rewritten columns by id, which keeps
 * what the server wrote after the backup. The SQL is read from
 * `docs/operations.md`, so the operator doc and this test cannot drift.
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPersistedEnvSecretPattern } from "../../observability/event-scrub.ts";
import { openDatabase } from "../client.ts";
import { createRepos } from "../repos/index.ts";
import { scrubStoredCredentials } from "./scrub-stored-credentials.ts";

// Fabricated values. None is a real credential.
const SHAPED_TOKEN = `ghs_${"C".repeat(36)}`;
const PATTERN = buildPersistedEnvSecretPattern({});
const OPERATIONS_DOC = join(import.meta.dir, "..", "..", "..", "docs", "operations.md");

/** The restore SQL block that follows the "To revert a completed pass" paragraph. */
function documentedRestoreSql(): string {
	const doc = readFileSync(OPERATIONS_DOC, "utf8");
	const section = doc.slice(doc.indexOf("To revert a completed pass"));
	const match = /```sql\n([\s\S]*?)```/.exec(section);
	if (match?.[1] === undefined)
		throw new Error("restore SQL block not found in docs/operations.md");
	return match[1];
}

interface StoredRow {
	readonly id: number;
	readonly payload: string;
}

describe("selective restore after a pass (sqlite file)", () => {
	test("puts the rewritten rows back and keeps rows written after the backup", async () => {
		const dir = mkdtempSync(join(tmpdir(), "warren-scrub-restore-"));
		const path = join(dir, "warren.db");
		const backupPath = join(dir, "pre-scrub.db");
		const server = await openDatabase({ path });
		try {
			const repos = createRepos(server);
			await repos.agents.upsert({ name: "bot", renderedJson: {} });
			const project = await repos.projects.create({
				gitUrl: "https://github.com/x/y.git",
				localPath: "/data/projects/x/y",
				defaultBranch: "main",
			});
			const { id: runId } = await repos.runs.create({
				agentName: "bot",
				projectId: project.id,
				renderedAgentJson: {},
				prompt: "x",
				trigger: "manual",
			});
			const insertRaw = server.raw.prepare(
				"INSERT INTO events (run_id, sandbox_event_seq, ts, kind, stream, payload_json) VALUES (?, ?, ?, 'stdout', 'stdout', ?)",
			);
			for (let seq = 1; seq <= 3; seq += 1) {
				insertRaw.run(
					runId,
					seq,
					`2026-11-01T00:00:0${seq}.000Z`,
					JSON.stringify({ text: `${seq} ${SHAPED_TOKEN}` }),
				);
			}
			await repos.toolCalls.recordUse({
				runId,
				seq: 1,
				ts: "2026-11-01T00:00:01.000Z",
				toolName: "Bash",
				command: `git push https://x:${SHAPED_TOKEN}@github.com/x/y`,
				filePaths: [`/tmp/${SHAPED_TOKEN}/push.log`],
				toolUseId: "tu_1",
			});
			const before = server.raw
				.query<StoredRow, []>("SELECT id, payload_json AS payload FROM events ORDER BY id")
				.all();
			const toolCallsBefore = server.raw
				.query<{ command: string; paths: string }, []>(
					"SELECT command, file_paths AS paths FROM tool_calls ORDER BY id",
				)
				.all();
			server.raw.exec(`VACUUM INTO '${backupPath}'`);
			// Written after the backup and before the pass: inside each table's
			// ceiling but absent from the backup, so the restore must skip them.
			await repos.events.append({
				runId,
				sandboxEventSeq: 50,
				ts: "2026-11-01T00:00:50.000Z",
				kind: "stdout",
				payload: { text: "between backup and pass" },
			});
			await repos.toolCalls.recordUse({
				runId,
				seq: 50,
				ts: "2026-11-01T00:00:50.000Z",
				toolName: "Bash",
				command: "echo between backup and pass",
				filePaths: ["/src/between.ts"],
				toolUseId: "tu_50",
			});

			const maintenance = await openDatabase({ path, skipMigrations: true });
			let seq = 100;
			const reports = await (async () => {
				try {
					return await scrubStoredCredentials(maintenance, {
						dryRun: false,
						envSecretPattern: PATTERN,
						batchSize: 2,
						sleep: async () => {
							seq += 1;
							await repos.events.append({
								runId,
								sandboxEventSeq: seq,
								ts: new Date().toISOString(),
								kind: "stdout",
								payload: { text: "written after the backup" },
							});
						},
					});
				} finally {
					await maintenance.close();
				}
			})();
			const throughId = (table: string): number =>
				reports.find((r) => r.table === table)?.throughId ?? -1;
			expect(reports.map((r) => r.changed)).toEqual([3, 1]);
			expect(reports.map((r) => r.scanned)).toEqual([4, 2]);

			const sql = documentedRestoreSql()
				.replace("<backup path>", backupPath)
				.replace("<events throughId>", String(throughId("events")))
				.replace("<tool_calls throughId>", String(throughId("tool_calls")));
			server.raw.exec(sql);

			const after = server.raw
				.query<StoredRow, []>("SELECT id, payload_json AS payload FROM events ORDER BY id")
				.all();
			expect(after.slice(0, 3)).toEqual(before);
			expect(after.slice(3).map((row) => JSON.parse(row.payload))).toEqual([
				{ text: "between backup and pass" },
				{ text: "written after the backup" },
			]);
			const toolCallRows = server.raw
				.query<{ command: string; paths: string }, []>(
					"SELECT command, file_paths AS paths FROM tool_calls ORDER BY id",
				)
				.all();
			expect(toolCallRows[0]).toEqual(toolCallsBefore[0]);
			expect(toolCallRows[0]?.command).toContain(SHAPED_TOKEN);
			expect(toolCallRows[1]).toEqual({
				command: "echo between backup and pass",
				paths: JSON.stringify(["/src/between.ts"]),
			});
		} finally {
			await server.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
