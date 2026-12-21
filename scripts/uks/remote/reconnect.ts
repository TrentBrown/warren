import type { RelayLink } from "../../../src/runtime/remote/profile.ts";
import { hostLayout } from "./host.ts";
import { type Approval, approval, bind, inspect, proof } from "./recovery-proof.ts";

// The trusted operator owns fencing, bounded calls and crash cleanup. Keep the
// lease until a successful commit or abort. See docs/persistent-relay.md.
type Lease = {
	approval: unknown;
	quiescent(): Promise<boolean>;
	retire(): Promise<boolean>;
	observe(): Promise<unknown>;
	start(link: RelayLink, layout: ReturnType<typeof hostLayout>): Promise<boolean>;
	diagnose(check: "absent" | "returned", scope: string): Promise<unknown>;
	commit(scope: string, deadline: number): Promise<boolean>;
	abort(): Promise<boolean>;
};
type Site = {
	acquire(): Promise<Lease | null>;
	now(): number;
	wait(ms: number): Promise<void>;
};

function monotonic(site: Site) {
	let last = 0;
	return () => {
		const time = site.now();
		if (!Number.isSafeInteger(time) || time <= 0 || time < last) throw new Error("Invalid time");
		last = time;
		return time;
	};
}

function timeline(read: () => number, expires: number) {
	let deadline = expires;
	function now() {
		const t = read();
		if (t >= deadline) throw new Error("Invalid time");
		return t;
	}
	function check(start: number, at: number, until = expires) {
		deadline = Math.min(deadline, at + 30001, until);
		if (at < start || at > now()) throw new Error("Stale observation");
	}
	return { now, check, deadline: () => deadline };
}

async function recover(site: Site, l: Lease, read: () => number) {
	const pins = approval.parse(l.approval);
	const clock = timeline(read, pins.previous.expiresAt);
	clock.now();
	if ((await l.quiescent()) !== true) throw new Error("Unsafe restart");
	clock.now();
	if ((await l.retire()) !== true) throw new Error("Retirement failed");
	const first = await ready(site, l, pins, clock);
	const { link, id } = bind(pins, first);
	const layout = hostLayout(JSON.stringify(link));
	clock.now();
	if ((await l.start(structuredClone(link), layout)) !== true) throw new Error("Start failed");
	for (const check of ["absent", "returned"] as const) {
		const requested = clock.now();
		const result = proof.parse(await l.diagnose(check, id));
		clock.check(requested, result.at);
		if (result.scope !== id || result.result !== check) throw new Error("Unqualified diagnostic");
	}
	const requested = clock.now();
	const last = inspect(await l.observe(), pins);
	clock.check(requested, last.at, last.until);
	if (last.backend !== link.backend || last.podIp !== link.podIp || last.node !== link.node)
		throw new Error("Backend changed");
	clock.now();
	if ((await l.commit(id, clock.deadline())) !== true) throw new Error("Activation failed");
	clock.now();
	return { status: "reconnected", scope: id, validBefore: clock.deadline() } as const;
}

async function ready(site: Site, l: Lease, pins: Approval, clock: ReturnType<typeof timeline>) {
	for (const delay of [0, 1000, 2000]) {
		const before = clock.now();
		if (delay) await site.wait(delay);
		const start = clock.now();
		if (start - before < delay) throw new Error("Short backoff");
		const raw = await l.observe();
		if (raw === "pending") continue;
		const first = inspect(raw, pins);
		clock.check(start, first.at, first.until);
		return first;
	}
	throw new Error("Backend unavailable");
}

async function drained(lease: Lease | null) {
	try {
		return lease !== null && (await lease.abort()) === true;
	} catch {
		return false;
	}
}

export function supervisor(site: Site) {
	const read = monotonic(site);
	let working = false;
	let uncertain = false;
	return async function reconnect() {
		if (uncertain) return { status: "cleanup-unconfirmed" } as const;
		if (working) return { status: "busy" } as const;
		working = true;
		let lease: Lease | null = null;
		try {
			lease = await site.acquire();
			if (lease === null) return { status: "busy" } as const;
			return await recover(site, lease, read);
		} catch {
			// A thrown acquisition may have taken the lease before the error.
			if (await drained(lease)) return { status: "stopped" } as const;
			uncertain = true;
			return { status: "cleanup-unconfirmed" } as const;
		} finally {
			working = false;
		}
	};
}
