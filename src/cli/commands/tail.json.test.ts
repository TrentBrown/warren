import { describe, expect, test } from "bun:test";
import { WarrenClientError } from "../../client/errors.ts";
import type { RunEvent, StreamRunEventsOptions, WarrenClient } from "../../client/index.ts";
import type { CliContext, OutputMode } from "../output.ts";
import { runTail } from "./tail.ts";

/**
 * A fake server for the bounded-page reader (warren#22): `rows` is the
 * stored event log (unique seqs since warren#26), `streamRunEvents` honors
 * `sinceSeq`/`limit` like `GET /runs/:id/events?since=&limit=`, and `getRun`
 * walks `states`.
 */
interface FakeServer {
	readonly client: WarrenClient;
	readonly rows: RunEvent[];
	readonly calls: StreamRunEventsOptions[];
}

function fakeServer(rows: RunEvent[], states: string[] = ["succeeded"]): FakeServer {
	const calls: StreamRunEventsOptions[] = [];
	let stateIdx = 0;
	const client = {
		probe: async () => undefined,
		getRun: async () => {
			const state = states[Math.min(stateIdx, states.length - 1)] ?? "succeeded";
			stateIdx += 1;
			return { id: "run-1", state };
		},
		streamRunEvents: (_runId: string, opts: StreamRunEventsOptions = {}) =>
			(async function* (): AsyncGenerator<RunEvent, void, void> {
				calls.push(opts);
				const since = opts.sinceSeq;
				const matching = [...rows]
					.map((row, index) => ({ row, index }))
					.filter(({ row }) => since === undefined || row.seq > since)
					.sort((a, b) => a.row.seq - b.row.seq || a.index - b.index)
					.map(({ row }) => row);
				for (const row of matching.slice(0, opts.limit ?? matching.length)) yield row;
			})(),
	} as unknown as WarrenClient;
	return { client, rows, calls };
}

function ev(id: number, seq: number): RunEvent {
	return {
		id,
		runId: "run-1",
		seq,
		ts: "2026-12-07T00:00:00.000Z",
		kind: "text",
		stream: "stdout",
		payload: { text: `event ${id}` },
	};
}

function capture(output: OutputMode = "json"): {
	context: CliContext;
	records: () => Array<Record<string, unknown>>;
	err: string[];
} {
	const out: string[] = [];
	const err: string[] = [];
	const context: CliContext = {
		env: {},
		stdio: { stdout: { write: (c) => out.push(c) }, stderr: { write: (c) => err.push(c) } },
		spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
		output,
		command: "tail",
	};
	const records = () =>
		out
			.join("")
			.trimEnd()
			.split("\n")
			.filter(Boolean)
			.map((l) => JSON.parse(l) as Record<string, unknown>);
	return { context, records, err };
}

const noSleep = { sleep: async () => {} };

function eventIds(records: Array<Record<string, unknown>>): number[] {
	return records.filter((r) => r.type === "event").map((r) => (r.data as RunEvent).id);
}

function lastCursor(records: Array<Record<string, unknown>>): string {
	const terminal = records[records.length - 1] ?? {};
	if (terminal.cursor !== undefined) return String(terminal.cursor);
	return String((terminal.data as { cursor: string }).cursor);
}

describe("runTail --json (warren#22, warren#26)", () => {
	test("emits-event-records-with-cursors-then-one-result-carrying-the-cursor", async () => {
		const server = fakeServer([ev(1, 1), ev(2, 2)]);
		const { context, records } = capture();
		const res = await runTail(context, { client: server.client, ...noSleep }, { runId: "run-1" });
		expect(res.exitCode).toBe(0);
		const all = records();
		for (const r of all) expect(r).toMatchObject({ schema: "warren.cli/v1", command: "tail" });
		expect(all.map((r) => r.type)).toEqual(["event", "event", "result"]);
		expect(all[0]).toMatchObject({ runId: "run-1", cursor: "1", data: { id: 1, seq: 1 } });
		expect(all[2]?.data).toEqual({
			runId: "run-1",
			cursor: "2",
			events: 2,
			follow: true,
			detached: false,
		});
		expect(res.cursor).toBe("2");
	});

	test("passes-steer-events-through-as-event-records", async () => {
		// docs/design/steering-authority.md: steer.* events are warren-authored
		// system-stream run events, so `warren tail` prints them like any event.
		const steer: RunEvent = {
			id: 7,
			runId: "run-1",
			seq: 3,
			ts: "2026-12-08T10:00:00.000Z",
			kind: "steer.sent",
			stream: "system",
			payload: { steerId: "stc_aaaaaaaaaaaa", kind: "guidance", body: "nudge" },
		};
		const server = fakeServer([ev(1, 1), steer]);
		const { context, records } = capture();
		await runTail(context, { client: server.client, ...noSleep }, { runId: "run-1" });
		const events = records().filter((r) => r.type === "event");
		expect(events[1]?.data).toEqual(steer);
	});

	test("resumes-with-after-at-every-split-without-gaps-or-repeats", async () => {
		// warren#26: seqs are unique per run; ids need not follow seq order.
		const rows = [ev(1, 1), ev(5, 2), ev(4, 3), ev(3, 4), ev(6, 5)];
		for (let n = 0; n <= rows.length; n++) {
			const first = fakeServer(rows.slice(0, n));
			const a = capture();
			await runTail(a.context, { client: first.client, ...noSleep }, { runId: "run-1" });
			const firstIds = eventIds(a.records());
			const cursor = lastCursor(a.records());
			const second = fakeServer(rows);
			const b = capture();
			await runTail(
				b.context,
				{ client: second.client, ...noSleep },
				{ runId: "run-1", ...(cursor !== "null" ? { after: cursor } : {}) },
			);
			const all = [...firstIds, ...eventIds(b.records())];
			expect(all.sort((x, y) => x - y)).toEqual([1, 3, 4, 5, 6]);
		}
	});

	test("pages-a-backlog-exactly-once", async () => {
		const rows: RunEvent[] = Array.from({ length: 130 }, (_, i) => ev(1000 + i, i + 1));
		const server = fakeServer(rows);
		const { context, records } = capture();
		await runTail(
			context,
			{ client: server.client, ...noSleep, pageSize: 50 },
			{ runId: "run-1", follow: false },
		);
		expect(eventIds(records())).toEqual(rows.map((r) => r.id));
		expect(server.calls.every((c) => c.limit === 50)).toBe(true);
		expect(server.calls.map((c) => c.sinceSeq)).toEqual([undefined, 50, 100]);
		expect(records().at(-1)).toMatchObject({ type: "result", data: { cursor: "130" } });
	});

	test("emits-a-row-inserted-in-the-post-terminal-interval", async () => {
		const server = fakeServer([ev(1, 1)], ["running", "succeeded"]);
		let sleeps = 0;
		const { context, records } = capture();
		await runTail(
			context,
			{
				client: server.client,
				sleep: async () => {
					sleeps += 1;
					// A writer commits a row after the run went terminal.
					if (sleeps === 2) server.rows.push(ev(9, 2));
				},
			},
			{ runId: "run-1" },
		);
		expect(eventIds(records())).toEqual([1, 9]);
	});

	test("a-server-that-ignores-since-ends-with-an-error-record", async () => {
		const server = fakeServer([ev(1, 1), ev(2, 2), ev(3, 3)]);
		const ignoring = {
			...server.client,
			streamRunEvents: (runId: string, opts: StreamRunEventsOptions) =>
				server.client.streamRunEvents(runId, { ...opts, sinceSeq: undefined }),
		} as unknown as WarrenClient;
		const { context, records } = capture();
		const res = await runTail(
			context,
			{ client: ignoring, ...noSleep, pageSize: 2 },
			{ runId: "run-1", follow: false },
		);
		expect(res.exitCode).toBe(1);
		expect(eventIds(records())).toEqual([1, 2]);
		const last = records().at(-1);
		expect(last).toMatchObject({ type: "error", exitCode: 1, error: { code: "command_failed" } });
		expect(last?.cursor).toBe("2");
	});

	test("resumes-a-legacy-cursor-without-loss-and-without-re-emitting-its-ids", async () => {
		// Pre-upgrade, a #22 reader emitted ids 1, 2, 4 and 5 (4 and 5 tied at
		// seq 4) and missed a steer (id 9) stored late at seq 3. The migration
		// kept the ids and renumbered in id order.
		const server = fakeServer([ev(1, 1), ev(2, 2), ev(4, 4), ev(5, 5), ev(9, 6), ev(10, 7)]);
		const { context, records } = capture();
		const res = await runTail(
			context,
			{ client: server.client, ...noSleep },
			{ runId: "run-1", follow: false, after: "4:5.4.2-2.1-3" },
		);
		expect(res.exitCode).toBe(0);
		expect(eventIds(records())).toEqual([9, 10]);
		expect(
			records()
				.filter((r) => r.type === "event")
				.map((r) => r.cursor),
		).toEqual(["6", "7"]);
		expect(res.cursor).toBe("7");
	});

	test("carries-a-transitional-cursor-while-legacy-ids-remain-ahead", async () => {
		// The migration moved listed ids 2 and 4 above the late steer (id 9).
		const rows = [ev(1, 1), ev(9, 2), ev(2, 3), ev(4, 4), ev(10, 5)];
		const first = capture();
		await runTail(
			first.context,
			{ client: fakeServer(rows).client, ...noSleep, pageSize: 2 },
			{ runId: "run-1", follow: false, after: "3:4.2-1" },
		);
		const events = first.records().filter((r) => r.type === "event");
		expect(events.map((r) => [(r.data as RunEvent).id, r.cursor])).toEqual([
			[1, "1~4.2"],
			[9, "2~4.2"],
			[10, "5"],
		]);
		for (const [i, r] of events.entries()) {
			const again = capture();
			await runTail(
				again.context,
				{ client: fakeServer(rows).client, ...noSleep },
				{ runId: "run-1", follow: false, after: String(r.cursor) },
			);
			expect(eventIds(again.records())).toEqual([1, 9, 10].slice(i + 1));
		}
	});

	test("a-read-failure-ends-with-an-error-record-carrying-the-cursor", async () => {
		const server = fakeServer([ev(1, 1)], ["running"]);
		let reads = 0;
		const failing = {
			...server.client,
			streamRunEvents: (runId: string, opts: StreamRunEventsOptions) => {
				reads += 1;
				if (reads > 1) throw new Error("connection reset");
				return server.client.streamRunEvents(runId, opts);
			},
		} as unknown as WarrenClient;
		const { context, records, err } = capture();
		const res = await runTail(context, { client: failing, ...noSleep }, { runId: "run-1" });
		expect(res.exitCode).toBe(1);
		expect(records().at(-1)).toMatchObject({
			type: "error",
			exitCode: 1,
			cursor: "1",
			error: { code: "command_failed", message: "connection reset" },
		});
		expect(err.join("")).toContain("connection reset");
	});

	test("a-rejected-token-on-a-read-keeps-exit-4", async () => {
		const server = fakeServer([ev(1, 1)]);
		const rejecting = {
			...server.client,
			streamRunEvents: () => {
				throw new WarrenClientError(401, "unauthorized", "token rejected");
			},
		} as unknown as WarrenClient;
		const { context, records } = capture();
		const res = await runTail(
			context,
			{ client: rejecting, ...noSleep },
			{ runId: "run-1", after: "7" },
		);
		expect(res.exitCode).toBe(4);
		expect(records()).toEqual([
			expect.objectContaining({
				type: "error",
				exitCode: 4,
				cursor: "7",
				error: expect.objectContaining({ code: "unauthorized" }),
			}),
		]);
	});

	test("a-preflight-failure-carries-the-after-cursor", async () => {
		const client = {
			probe: async () => {
				throw Object.assign(new Error("warren unreachable"), { code: "warren_unreachable" });
			},
		} as unknown as WarrenClient;
		const { context, records } = capture();
		const res = await runTail(context, { client }, { runId: "run-1", after: "5:9" });
		expect(res.exitCode).toBe(3);
		expect(records()).toEqual([
			expect.objectContaining({ type: "error", exitCode: 3, cursor: "5:9" }),
		]);
		const empty = capture();
		await runTail(empty.context, { client }, { runId: "", after: "5:9" });
		expect(empty.records()).toEqual([expect.objectContaining({ exitCode: 2, cursor: "5:9" })]);
	});

	test("a-sigint-detach-ends-with-a-detached-result-and-exit-130", async () => {
		const server = fakeServer([ev(1, 1)], ["running"]);
		let handler: (() => void) | undefined;
		const { context, records } = capture();
		const res = await runTail(
			context,
			{
				client: server.client,
				sleep: async () => handler?.(),
				onSigint: (h) => {
					handler = h;
					return () => {};
				},
			},
			{ runId: "run-1" },
		);
		expect(res.exitCode).toBe(130);
		expect(records().at(-1)).toMatchObject({
			type: "result",
			data: { cursor: "1", events: 1, detached: true },
		});
	});

	test("reports-the-after-cursor-when-nothing-new-was-emitted", async () => {
		const server = fakeServer([ev(1, 1)]);
		const { context, records } = capture();
		await runTail(context, { client: server.client, ...noSleep }, { runId: "run-1", after: "1" });
		expect(records()).toEqual([
			expect.objectContaining({
				type: "result",
				data: expect.objectContaining({ cursor: "1", events: 0 }),
			}),
		]);
	});

	test("rejects-a-malformed-cursor-and-after-with-from-seq-with-exit-2", async () => {
		for (const args of [{ after: "x:1" }, { after: "3", fromSeq: 3 }]) {
			const server = fakeServer([]);
			const { context, records } = capture();
			const res = await runTail(context, { client: server.client }, { runId: "run-1", ...args });
			expect(res.exitCode).toBe(2);
			expect(records()).toEqual([
				expect.objectContaining({ type: "error", exitCode: 2, cursor: null }),
			]);
			expect(server.calls).toHaveLength(0);
		}
	});

	test("reports-an-unreachable-server-as-an-exit-3-error-record", async () => {
		const client = {
			probe: async () => {
				throw Object.assign(new Error("warren unreachable"), { code: "warren_unreachable" });
			},
		} as unknown as WarrenClient;
		const { context, records } = capture();
		const res = await runTail(context, { client }, { runId: "run-1" });
		expect(res.exitCode).toBe(3);
		expect(records()).toEqual([
			expect.objectContaining({
				type: "error",
				exitCode: 3,
				error: expect.objectContaining({ code: "warren_unreachable" }),
			}),
		]);
	});

	test("keeps-the-ndjson-and-pretty-per-event-formats", async () => {
		const ndjson = capture("ndjson");
		await runTail(
			ndjson.context,
			{ client: fakeServer([ev(1, 1)]).client, ...noSleep },
			{ runId: "run-1", follow: false },
		);
		expect(ndjson.records()).toEqual([ev(1, 1) as unknown as Record<string, unknown>]);
		const out: string[] = [];
		const pretty: CliContext = {
			...capture("pretty").context,
			stdio: { stdout: { write: (c) => out.push(c) }, stderr: { write: () => {} } },
		};
		await runTail(
			pretty,
			{ client: fakeServer([ev(1, 1)]).client, ...noSleep },
			{ runId: "run-1", follow: false },
		);
		expect(out.join("")).toContain("event 1");
	});
});
