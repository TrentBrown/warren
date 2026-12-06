/**
 * SQLite open and close against a second process (warren#19). The ui-visual
 * fixture seeds a database, closes it and boots warren on it in a child
 * process. The child failed at start with `database is locked` when the
 * seeder's deferred close ran during the child's open.
 */

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "./client.ts";
import { createRepos } from "./repos/index.ts";
import { projects } from "./schema.ts";

function tempDbPath(): { dir: string; path: string } {
	const dir = mkdtempSync(join(tmpdir(), "warren-db-close-"));
	return { dir, path: join(dir, "warren.db") };
}

/** Bytes still in the write-ahead log: 0 once the last connection checkpointed it on close. */
function walBytes(path: string): number {
	const wal = `${path}-wal`;
	return existsSync(wal) ? statSync(wal).size : 0;
}

/**
 * Hold an exclusive lock on the database file from another process for
 * `holdMs`, and resolve once it is taken. A connection closing as the last
 * one holds this lock while it checkpoints the WAL. In rollback-journal mode
 * with exclusive locking, a write takes the file lock and keeps it, so any
 * reader is refused until the child closes.
 */
async function holdExclusiveLock(
	path: string,
	holdMs: number,
): Promise<{ readonly exited: Promise<number> }> {
	const script = `
		import { Database } from "bun:sqlite";
		const db = new Database(${JSON.stringify(path)});
		db.exec("PRAGMA journal_mode = DELETE");
		db.exec("PRAGMA locking_mode = EXCLUSIVE");
		db.exec("BEGIN EXCLUSIVE");
		db.exec("CREATE TABLE IF NOT EXISTS lock_probe (x)");
		db.exec("COMMIT");
		console.log("locked");
		await Bun.sleep(${holdMs});
		db.close();
	`;
	const child = Bun.spawn(["bun", "-e", script], { stdout: "pipe", stderr: "inherit" });
	const reader = child.stdout.getReader();
	const { value } = await reader.read();
	reader.releaseLock();
	expect(new TextDecoder().decode(value)).toContain("locked");
	// Wrapped: an async function returning the bare promise would wait for it.
	return { exited: child.exited };
}

describe("openDatabase (sqlite file)", () => {
	test("close() finishes the close before it resolves", async () => {
		const { dir, path } = tempDbPath();
		try {
			const db = await openDatabase({ path });
			// Drizzle prepares a statement per query. Before warren#19 these
			// kept bun:sqlite from closing, so the WAL stayed open and unflushed
			// until a later garbage collection.
			await createRepos(db).projects.create({
				id: "prj_close00000001",
				gitUrl: "https://github.com/acme/close.git",
				localPath: join(dir, "clone"),
				defaultBranch: "main",
				hasSeeds: false,
			});
			expect(db.drizzle.select().from(projects).all()).toHaveLength(1);
			expect(walBytes(path)).toBeGreaterThan(0);

			await db.close();

			expect(walBytes(path)).toBe(0);
			expect(() => db.raw.query("SELECT 1").get()).toThrow();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("close() still finishes when an unreferenced statement is not yet finalized", async () => {
		const { dir, path } = tempDbPath();
		try {
			const db = await openDatabase({ path });
			// Prepared past the tracking and dropped: only a collection finalizes
			// it, as with a statement collected before the close but not yet swept.
			(() => {
				Database.prototype.prepare.call(db.raw, "SELECT 1").get();
			})();
			db.raw.exec("CREATE TABLE IF NOT EXISTS close_probe (x)");
			db.raw.exec("INSERT INTO close_probe VALUES (1)");
			expect(walBytes(path)).toBeGreaterThan(0);

			await db.close();

			expect(walBytes(path)).toBe(0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("waits for a lock another process holds briefly instead of failing the open", async () => {
		const { dir, path } = tempDbPath();
		try {
			const seeded = await openDatabase({ path });
			await seeded.close();

			const lock = await holdExclusiveLock(path, 400);
			const db = await openDatabase({ path });
			try {
				expect(db.raw.query<{ n: number }, []>("SELECT count(*) AS n FROM projects").get()).toEqual(
					{ n: 0 },
				);
			} finally {
				await db.close();
			}
			expect(await lock.exited).toBe(0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
