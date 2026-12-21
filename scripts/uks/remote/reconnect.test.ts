import { expect, test } from "bun:test";
import { type RelayLink, scope } from "../../../src/runtime/remote/profile.ts";
import { hostFixture } from "./host-fixture.ts";
import { supervisor } from "./reconnect.ts";

function lab(link: RelayLink) {
	const identity = {
		installation: crypto.randomUUID(),
		volume: crypto.randomUUID(),
		device: "relay",
	};
	const pod = { node: link.node, uid: link.backend, ip: link.podIp };
	const calls: string[] = [];
	const control = {
		time: Date.now(),
		pending: 0,
		throwAt: "",
		abort: true,
		idle: true,
		report: {
			at: 0,
			identity: { ...identity },
			policy: link.policy,
			peer: link.peer,
			hostPin: link.hostPin,
			deviceValidUntil: link.expiresAt,
			qualified: true,
			owners: [pod],
			endpoints: [{ uid: pod.uid, ip: pod.ip, ready: true }],
			writers: [pod.uid],
			previous: { uid: pod.uid, state: "same" },
		},
		alter: (phase: string) => {
			void phase;
		},
		proof: {},
	};
	function step(phase: string) {
		calls.push(phase);
		control.alter(phase);
		if (phase === control.throwAt) throw new Error("SENTINEL");
	}
	const starts: RelayLink[] = [];
	const forwards: string[] = [];
	const lease = {
		async quiescent() {
			return control.idle;
		},
		approval: { identity, previous: link, nodes: [7, 8] },
		async retire() {
			step("retire");
			return true;
		},
		async observe() {
			step("observe");
			if (control.pending > 0) {
				control.pending--;
				return "pending";
			}
			return { ...control.report, at: control.report.at || control.time };
		},
		async start(next: RelayLink, layout: { files: Record<string, string> }) {
			step("start");
			starts.push(next);
			forwards.push(layout.files["warren-relay-forwarder.service"] ?? "");
			return true;
		},
		async diagnose(result: string, id: string) {
			step(result);
			return { at: control.time, result, scope: id, ...control.proof };
		},
		async commit(id: string, deadline: number) {
			step("commit");
			return id === scope(starts.at(-1) ?? link) && deadline > 0;
		},
		async abort() {
			step("abort");
			return control.abort;
		},
	};
	const reconnect = supervisor({
		async acquire() {
			step("acquire");
			return lease;
		},
		now: () => control.time,
		async wait(ms) {
			step(String(ms));
			control.time += ms;
		},
	});
	return { calls, control, starts, forwards, reconnect };
}
type Lab = ReturnType<typeof lab>;
function replace(l: Lab, uid: string, ip: string, node: number) {
	Object.assign(l.control.report, {
		owners: [{ uid, ip, node }],
		endpoints: [{ uid, ip, ready: true }],
		writers: [uid],
	});
	l.control.report.previous.state = "released";
}

test("same Pod, same-address replacement and relocation rebuild only the scoped reverse bind", async () => {
	using f = hostFixture();
	for (const [changed, ip, node] of [
		[false, f.link.podIp, 7],
		[true, f.link.podIp, 7],
		[true, "10.0.0.82", 8],
	] as const) {
		const l = lab(f.link);
		const backend = changed ? crypto.randomUUID() : f.link.backend;
		if (changed) replace(l, backend, ip, node);
		const outcome = await l.reconnect();
		expect(l.calls).toEqual([
			"acquire",
			"retire",
			"observe",
			"start",
			"absent",
			"returned",
			"observe",
			"commit",
		]);
		const [link] = l.starts;
		if (!link) throw new Error("no start");
		expect(link.session).not.toBe(f.link.session);
		expect(link).toEqual({ ...f.link, node, podIp: ip, backend, session: link.session });
		expect(l.forwards[0]).toContain(`-R ${ip}:8443:${f.link.contract.callbackIp}:8443`);
		expect(outcome).toEqual({
			status: "reconnected",
			scope: scope(link),
			validBefore: l.control.time + 30001,
		});
	}
});

test("reject ambiguous or mismatched ownership before starting", async () => {
	using f = hostFixture();
	const good = lab(f.link).control.report;
	const other = crypto.randomUUID();
	for (const patch of [
		{ owners: [] },
		{ owners: [...good.owners, ...good.owners] },
		{ writers: [other] },
		{ writers: [other, other] },
		{ endpoints: [] },
		{ endpoints: [...good.endpoints, ...good.endpoints] },
		{ endpoints: [{ ...good.endpoints[0], ready: false }] },
		{ endpoints: [{ ...good.endpoints[0], uid: other }] },
		{ endpoints: [{ ...good.endpoints[0], ip: "10.0.0.8" }] },
		{ qualified: false },
		{ peer: "100.64.0.9" },
		{ hostPin: "a".repeat(64) },
		{ policy: "a".repeat(64) },
		{ previous: { uid: other, state: "released" } },
		{ deviceValidUntil: 1 },
		{ at: 1 },
		{ at: f.link.expiresAt },
		...[{ device: "other" }, { installation: other }, { volume: other }].map((x) => ({
			identity: { ...good.identity, ...x },
		})),
	]) {
		const l = lab(f.link);
		Object.assign(l.control.report, patch);
		expect(await l.reconnect()).toEqual({ status: "stopped" });
		expect(l.starts).toHaveLength(0);
	}
	for (const [uid, ip, node, state] of [
		[other, f.link.podIp, 7, "same"],
		[other, f.link.podIp, 9, "fenced"],
		[f.link.backend, f.link.podIp, 8, "same"],
		[f.link.backend, "10.0.0.12", 7, "same"],
	] as const) {
		const l = lab(f.link);
		replace(l, uid, ip, node);
		l.control.report.previous.state = state;
		expect(await l.reconnect()).toEqual({ status: "stopped" });
		expect(l.starts).toHaveLength(0);
	}
});

test("only a temporarily missing backend gets bounded backoff, concurrent recovery is refused", async () => {
	using f = hostFixture();
	for (const pending of [2, 3]) {
		const l = lab(f.link);
		l.control.pending = pending;
		const first = l.reconnect();
		expect(await l.reconnect()).toEqual({ status: "busy" });
		expect((await first).status).toBe(pending === 2 ? "reconnected" : "stopped");
		expect(l.calls.slice(0, 7)).toEqual([
			"acquire",
			"retire",
			"observe",
			"1000",
			"observe",
			"2000",
			"observe",
		]);
		expect(l.starts).toHaveLength(pending === 2 ? 1 : 0);
	}
});

test("every failed phase drains without a second start or a raw error", async () => {
	using f = hostFixture();
	for (const phase of [
		"acquire",
		"retire",
		"observe",
		"start",
		"absent",
		"returned",
		"commit",
		"abort",
	]) {
		const l = lab(f.link);
		l.control.throwAt = phase;
		if (phase === "abort") l.control.report.qualified = false;
		const uncertain = phase === "acquire" || phase === "abort";
		expect(await l.reconnect()).toEqual({ status: uncertain ? "cleanup-unconfirmed" : "stopped" });
		if (phase !== "acquire") expect(l.calls.at(-1)).toBe("abort");
		expect(l.starts.length).toBeLessThanOrEqual(1);
		if (uncertain) {
			expect(await l.reconnect()).toEqual({ status: "cleanup-unconfirmed" });
			expect(l.calls.filter((c) => c === "acquire")).toHaveLength(1);
		}
	}
});

test("evidence expires during recovery and ownership must still match at confirmation", async () => {
	using f = hostFixture();
	for (const patch of [
		{ scope: scope(f.link) },
		{ at: 1 },
		{ result: "returned" },
		{ result: "failed" },
		{ at: f.link.expiresAt },
	]) {
		const l = lab(f.link);
		l.control.proof = patch;
		expect(await l.reconnect()).toEqual({ status: "stopped" });
		expect(l.calls).not.toContain("commit");
	}
	for (const phase of ["start", "absent", "returned", "commit"]) {
		const l = lab(f.link);
		l.control.alter = (p) => {
			if (p === phase) l.control.time += 30001;
		};
		expect(await l.reconnect()).toEqual({ status: "stopped" });
		expect(l.calls.at(-1)).toBe("abort");
	}
	const l = lab(f.link);
	l.control.alter = (p) => {
		if (p === "returned") replace(l, crypto.randomUUID(), f.link.podIp, 8);
	};
	expect(await l.reconnect()).toEqual({ status: "stopped" });
	expect(l.calls).not.toContain("commit");
});

test("expiry and clock rollback cannot complete recovery", async () => {
	using f = hostFixture();
	for (const phase of ["retire", "start", "commit"]) {
		const l = lab(f.link);
		l.control.alter = (p) => {
			if (p === phase) l.control.time = f.link.expiresAt;
		};
		expect(await l.reconnect()).toEqual({ status: "stopped" });
	}
	const l = lab(f.link);
	l.control.alter = (p) => {
		if (p === "returned") l.control.time--;
	};
	expect(await l.reconnect()).toEqual({ status: "stopped" });
	const lost = lab(f.link);
	lost.control.abort = false;
	lost.control.report.qualified = false;
	expect(await lost.reconnect()).toEqual({ status: "cleanup-unconfirmed" });
});

test("recovery requires a confirmed quiescent restart window before retirement", async () => {
	using f = hostFixture();
	const l = lab(f.link);
	l.control.idle = false;
	expect(await l.reconnect()).toEqual({ status: "stopped" });
	expect(l.calls).toEqual(["acquire", "abort"]);
	expect(l.starts).toHaveLength(0);
});

test("a supervisor keeps clock history after a drain and after observed expiry", async () => {
	using f = hostFixture();
	for (const expired of [false, true]) {
		const l = lab(f.link);
		const t = l.control.time;
		if (expired) l.control.time = f.link.expiresAt;
		else l.control.throwAt = "retire";
		expect(await l.reconnect()).toEqual({ status: "stopped" });
		l.control.throwAt = "";
		l.control.time = t - 1;
		expect(await l.reconnect()).toEqual({ status: "stopped" });
		expect(l.starts).toHaveLength(0);
	}
});
