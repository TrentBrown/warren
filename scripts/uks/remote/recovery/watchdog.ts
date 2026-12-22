import { z } from "zod";
import { request, type SitePaths } from "./bridge.ts";
import { SUPERVISION_MS } from "./custody.ts";
import { type Entry, Journal } from "./journal.ts";

// Journal.tick samples time inside the transaction. A suspended writer can
// outlive supervision before COMMIT, even when the evidence is still fresh.
// Count the entire watch exchange and commit against the same interval.
export function confirmWatch(row: Entry, reply: Awaited<ReturnType<typeof request>>) {
	const now = Date.now();
	if (
		reply.action !== "watch" ||
		now < row.high ||
		now >= Math.min(row.until, reply.deadline) ||
		performance.now() - reply.started >= SUPERVISION_MS
	)
		throw new Error("Watch confirmation expired");
}

const yes = z.literal(true);
export async function isolate(site: SitePaths, db: Journal, id: string) {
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

export async function stop(site: SitePaths, db: Journal, id: string) {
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
			confirmWatch(after, reply);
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
