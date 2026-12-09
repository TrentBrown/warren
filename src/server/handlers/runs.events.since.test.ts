/**
 * `GET /runs/:id/events?since=&limit=` over HTTP with two authors (warren#26,
 * spec AC8). Sandbox (bridge) rows and Warren notices are stored concurrently
 * through the real `EventsRepo`; a client pages by the last returned `seq`
 * over several pages and must visit every row exactly once, in `seq` order.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { openDatabase, type WarrenDb } from "../../db/client.ts";
import { createRepos, type Repos } from "../../db/repos/index.ts";
import { FakeProvider } from "../../runtime/fake/fake-provider.ts";
import { NO_AUTH } from "../auth.ts";
import { startServer } from "../server.ts";
import type { ServeHandle } from "../types.ts";
import { depsFor, silentLogger, tcpUrl } from "./runs.test-helpers.ts";

interface WireEvent {
	readonly id: number;
	readonly seq: number;
	readonly kind: string;
}

let db: WarrenDb;
let repos: Repos;
let handle: ServeHandle;
let runId: string;

beforeEach(async () => {
	db = await openDatabase({ path: ":memory:" });
	repos = createRepos(db);
	await repos.agents.upsert({ name: "x", renderedJson: { name: "x" } });
	const project = await repos.projects.create({
		gitUrl: "https://github.com/x/y.git",
		localPath: "/data/projects/x/y",
		defaultBranch: "main",
	});
	runId = (
		await repos.runs.create({
			agentName: "x",
			projectId: project.id,
			prompt: "p",
			renderedAgentJson: { name: "x", sections: { system: "x" } },
			trigger: "manual",
		})
	).id;
	handle = startServer(await depsFor(repos, new FakeProvider()), {
		transport: { kind: "tcp", hostname: "127.0.0.1", port: 0 },
		auth: NO_AUTH,
		logger: silentLogger,
	});
});

afterEach(async () => {
	await handle.stop();
	await db.close();
});

/** Store `n` bridge rows and `m` Warren notices concurrently, interleaved. */
async function storeBothAuthors(n: number, m: number): Promise<void> {
	const bridge = (async () => {
		for (let i = 1; i <= n; i += 1) {
			await repos.events.append({
				runId,
				sourceSeq: i,
				origin: "warren",
				ts: new Date().toISOString(),
				kind: "text",
				stream: "stdout",
				payload: { line: i },
			});
		}
	})();
	const notices = (async () => {
		for (let i = 1; i <= m; i += 1) {
			await repos.events.append({
				runId,
				ts: new Date().toISOString(),
				kind: "steer.sent",
				stream: "system",
				payload: { note: i },
			});
			await new Promise((r) => setTimeout(r, i % 3));
		}
	})();
	await Promise.all([bridge, notices]);
}

async function page(since: number, limit: number): Promise<WireEvent[]> {
	const res = await fetch(`${tcpUrl(handle)}/runs/${runId}/events?since=${since}&limit=${limit}`);
	expect(res.status).toBe(200);
	const text = (await res.text()).trim();
	return text === "" ? [] : text.split("\n").map((l) => JSON.parse(l) as WireEvent);
}

describe("GET /runs/:id/events?since=&limit= (warren#26)", () => {
	test("paging by the last seq visits every row of both authors once, in order", async () => {
		await storeBothAuthors(30, 17);
		const stored = await repos.events.listByRun(runId);
		expect(stored).toHaveLength(47);
		expect(new Set(stored.map((r) => r.kind))).toEqual(new Set(["text", "steer.sent"]));

		const seen: WireEvent[] = [];
		let since = 0;
		let pages = 0;
		while (true) {
			const rows = await page(since, 8);
			pages += 1;
			for (const row of rows) expect(row.seq).toBeGreaterThan(since);
			seen.push(...rows);
			if (rows.length < 8) break;
			since = rows[rows.length - 1]?.seq ?? since;
		}

		expect(pages).toBe(6);
		expect(seen.map((e) => e.id)).toEqual(stored.map((r) => r.id));
		expect(seen.map((e) => e.seq)).toEqual(stored.map((_, i) => i + 1));
	});

	test("rows stored after a page arrive on the next page from its last seq", async () => {
		await storeBothAuthors(5, 3);
		const first = await page(0, 100);
		expect(first).toHaveLength(8);
		const since = first[first.length - 1]?.seq ?? 0;

		await storeBothAuthors(4, 4);
		const next = await page(since, 100);
		expect(next.map((e) => e.seq)).toEqual([9, 10, 11, 12, 13, 14, 15, 16]);
		expect(await page(next[next.length - 1]?.seq ?? 0, 100)).toEqual([]);
	});
});
