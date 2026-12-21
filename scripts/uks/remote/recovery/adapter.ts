import { randomBytes } from "node:crypto";
import { z } from "zod";
import { type RelayLink, scope } from "../../../../src/runtime/remote/profile.ts";
import { verifyReturn } from "../../../../src/runtime/remote/relay/callback.ts";
import { channel, exchange } from "../../../../src/runtime/remote/relay/channel.ts";
import type { hostLayout } from "../host.ts";
import { supervisor } from "../reconnect.ts";
import { inspect } from "../recovery-proof.ts";
import { request, type SitePaths } from "./bridge.ts";
import { idle } from "./idle.ts";
import { type Entry, Journal } from "./journal.ts";

const yes = z.literal(true);
const key = () => randomBytes(32).toString("hex");
const held = z.strictObject({
	intake: yes,
	scheduler: yes,
	launches: yes,
	restart: yes,
	backup: yes,
	workspaces: yes,
	idle: yes,
});
const health = z.strictObject({
	held: yes,
	tunnel: yes,
	console: yes,
	database: yes,
	service: yes,
	scope: z.string(),
});
const answer = z.strictObject({
	status: z.literal(200),
	validUtf8: yes,
	text: z.string().max(256),
});

async function isolate(site: SitePaths, db: Journal, id: string) {
	const fenced = db.fence(id);
	if (!fenced) return db.read().generation === id && db.read().phase === "stopped";
	let ok = false;
	try {
		const reply = await request(site, fenced, "isolate");
		ok = z
			.strictObject({ isolated: yes, withdrawn: yes, localSafe: yes })
			.safeParse(reply.value).success;
	} catch {
		/* Persist uncertainty even when the bridge is unavailable. */
	}
	return db.settled(id, ok);
}

class Recovery {
	readonly approval;
	private until: number;
	private current?: { link: RelayLink; apiKey: string; diagnosticKey: string };
	private readonly times: { api?: number; fixture?: number } = {};
	constructor(
		private readonly site: SitePaths,
		private readonly db: Journal,
		private readonly entry: Entry,
	) {
		this.approval = entry.pins;
		this.until = entry.until;
	}
	private tick() {
		return this.db.tick(this.entry.generation, "working", this.until);
	}
	private async call(op: Parameters<typeof request>[2], data?: unknown) {
		const reply = await request(this.site, this.tick(), op, data);
		this.db.tick(this.entry.generation, "working", this.until, undefined, reply.completed);
		return reply;
	}
	async quiescent() {
		yes.parse((await this.call("withdraw")).value);
		held.parse((await this.call("hold")).value);
		return idle(this.site.primary);
	}
	async retire() {
		return yes.parse((await this.call("retire")).value);
	}
	async observe() {
		const before = this.tick().high;
		const { value: v, at } = await this.call("observe");
		if (v !== "pending") {
			const fact = inspect(v, this.approval);
			if (fact.at < before || fact.at > at) throw new Error("Stale observation");
			this.until = Math.min(this.until, fact.at + 30001, fact.until);
			this.tick();
		}
		return v;
	}
	private async healthy(id: string) {
		const result = health.parse((await this.call("health", { scope: id })).value);
		if (result.scope !== id || !idle(this.site.primary)) throw new Error("Host unavailable");
	}
	async start(link: RelayLink, layout: ReturnType<typeof hostLayout>) {
		const id = scope(link);
		const observed = inspect(await this.observe(), this.approval);
		if (
			observed.backend !== link.backend ||
			observed.node !== link.node ||
			observed.podIp !== link.podIp ||
			layout.scope !== id
		)
			return false;
		const apiKey = key(),
			callbackKey = key(),
			diagnosticKey = key();
		const staged = {
			layout,
			primary: { mode: "relay", link, apiKey, callbackKey, diagnosticKey },
			api: { role: "api", link, apiKey },
			callback: { role: "callback", link, callbackKey },
		};
		yes.parse((await this.call("install", staged)).value);
		await this.healthy(id);
		this.current = { link, apiKey, diagnosticKey };
		return true;
	}
	async diagnose(check: "absent" | "returned", id: string) {
		const active = this.current;
		if (!active || scope(active.link) !== id) throw new Error("Unbound diagnostic");
		this.tick();
		if (check === "absent") {
			const api = channel("api", active.link, active.apiKey, this.site.socket);
			const result = await exchange(api, { op: "read" }, 6500);
			z.strictObject({ present: z.literal(false) }).parse(result);
			this.times.api = this.tick().high;
		} else {
			await verifyReturn(active, async (path, token) =>
				answer.parse((await this.call("return", { scope: id, path, token })).value),
			);
			this.times.fixture = this.tick().high;
		}
		return { result: check, scope: id, at: this.tick().high };
	}
	async commit(id: string, deadline: number) {
		const link = this.current?.link;
		const { api, fixture } = this.times;
		if (!link || !api || !fixture || scope(link) !== id) return false;
		this.until = Math.min(this.until, deadline);
		await this.healthy(id);
		const evidence = {
			scope: id,
			checks: { api: { at: api, result: "healthy" }, fixture: { at: fixture, result: "healthy" } },
		};
		yes.parse((await this.call("publish", { evidence, validBefore: this.until })).value);
		const bound = this.db.tick(this.entry.generation, "working", this.until, link);
		const released = await request(this.site, bound, "release", { scope: id });
		yes.parse(released.value);
		this.db.tick(bound.generation, "bound", this.until, undefined, released.completed);
		return true;
	}
	abort() {
		return isolate(this.site, this.db, this.entry.generation);
	}
}

export async function recover(site: SitePaths) {
	using db = new Journal(site.root);
	const entry = db.claim();
	if (entry === "busy") return { status: "busy" } as const;
	if ("stop" in entry) return await stop(site, db, entry.stop);
	const lease = new Recovery(site, db, entry);
	const result = await supervisor({
		acquire: async () => lease,
		now: Date.now,
		wait: (ms) => Bun.sleep(ms),
	})();
	if (result.status !== "reconnected") return result;
	try {
		const active = db.tick(entry.generation, "active");
		return { ...result, validBefore: active.until };
	} catch {
		return await stop(site, db, entry.generation);
	}
}

async function stop(site: SitePaths, db: Journal, id: string) {
	return { status: (await isolate(site, db, id)) ? "stopped" : "cleanup-unconfirmed" } as const;
}
export async function watch(site: SitePaths) {
	using db = new Journal(site.root);
	const id = db.read().generation;
	try {
		let row = db.tick(id, "watch");
		// A single attempt can advance armed -> working -> bound -> active.
		for (let i = 0; i < 4; i++) {
			const reply = await request(site, row, "watch", { phase: row.phase });
			const after = db.tick(id, "watch", undefined, undefined, reply.completed);
			if (after.phase === row.phase) {
				yes.parse(reply.value);
				return { status: "guarded" } as const;
			}
			z.union([yes, z.literal("changed")]).parse(reply.value);
			row = after;
		}
	} catch {
		// Fail closed on loss of custody or an unverifiable response.
	}
	return await stop(site, db, id);
}
