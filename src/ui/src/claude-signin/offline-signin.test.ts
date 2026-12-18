import { describe, expect, test } from "bun:test";
import { OfflineSignIn, type SignInPhase } from "./offline-signin.ts";

const success = "authenticated-eligible-included-only";

function at<K extends SignInPhase["kind"]>(worker: OfflineSignIn, kind: K) {
	const phase = worker.phase;
	if (phase.kind !== kind) throw new Error(`Expected ${kind}, got ${phase.kind}`);
	return phase as Extract<SignInPhase, { kind: K }>;
}

function setup(stop: "waiting" | "confirm" | "launcher" | "ready" = "launcher") {
	const clock = { now: 100 };
	const worker = new OfflineSignIn(1, () => clock.now);
	expect(worker.claim(worker.target.run)).toBe(true);
	if (stop !== "waiting") worker.request();
	if (stop === "launcher" || stop === "ready") worker.confirm(at(worker, "confirm"));
	if (stop === "ready") worker.reply(at(worker, "launcher"), success);
	expect(worker.phase.kind).toBe(stop);
	return { worker, clock };
}

describe("OfflineSignIn", () => {
	test("only the original offer and subsequent launcher are valid once", () => {
		const { worker } = setup("waiting");
		const other = setup("confirm").worker;
		const staleOffer = at(other, "confirm");
		other.confirm(staleOffer);
		const stale = at(other, "launcher");
		worker.confirm(staleOffer);
		worker.reply(stale, success);
		expect(worker.phase.kind).toBe("waiting");
		worker.request();
		const offer = at(worker, "confirm");
		expect(Object.isFrozen(offer)).toBe(true);
		expect(Object.isFrozen(offer.target)).toBe(true);
		worker.request();
		worker.confirm(staleOffer);
		worker.confirm({ ...offer });
		worker.reply(stale, success);
		expect(worker.phase).toBe(offer);
		worker.confirm(offer);
		const active = at(worker, "launcher");
		expect(active.deadline).toBe(offer.deadline);
		worker.confirm(offer);
		worker.reply(stale, success);
		worker.reply({ ...active }, success);
		expect(worker.phase).toBe(active);
		worker.reply(active, success);
		const ready = at(worker, "ready");
		worker.reply(active, "expired");
		expect(worker.phase).toBe(ready);
		worker.cancel();
		worker.reply(active, success);
		expect(at(worker, "closed").reason).toBe("cancelled");
	});

	for (const stage of ["waiting", "confirm", "launcher", "ready"] as const) {
		test(`invalidates each target field and loss while ${stage}`, async () => {
			for (const key of [...Object.keys(setup(stage).worker.target), null]) {
				const { worker } = setup(stage);
				worker.observe(key ? { ...worker.target, [key]: "changed" } : null);
				await worker.closed;
				expect(at(worker, "closed").reason).toBe(key ? "target" : "lost");
				worker.observe(worker.target);
				worker.request();
				expect(worker.claim(worker.target.run)).toBe(false);
			}
		});

		test(`cancellation while ${stage} releases once and is final`, async () => {
			const { worker } = setup(stage);
			let releases = 0;
			const released = worker.closed.then(() => releases++);
			worker.cancel();
			const closed = at(worker, "closed");
			worker.cancel();
			worker.observe(null);
			worker.tick();
			await released;
			expect(releases).toBe(1);
			expect(worker.phase).toBe(closed);
			expect(closed.reason).toBe("cancelled");
		});

		test(`expiry takes precedence over cancellation and loss while ${stage}`, async () => {
			const expected = stage === "ready" ? "expired" : "timeout";
			const actions = [
				(worker: OfflineSignIn) => worker.cancel(),
				(worker: OfflineSignIn) => worker.observe(null),
				(worker: OfflineSignIn) => worker.observe({ ...worker.target, uid: "replacement" }),
			];
			for (const delay of [0, 10_000]) {
				for (const action of actions) {
					const { worker, clock } = setup(stage);
					clock.now = at(worker, stage).deadline + delay;
					action(worker);
					await worker.closed;
					expect(at(worker, "closed").reason).toBe(expected);
				}
			}
		});

		test(`checks deadline equality on ticks and delayed input while ${stage}`, () => {
			for (const delay of [0, 10_000]) {
				const { worker, clock } = setup(stage);
				const phase = at(worker, stage);
				clock.now = phase.deadline + delay;
				switch (phase.kind) {
					case "waiting":
						worker.request();
						break;
					case "confirm":
						worker.confirm(phase);
						break;
					case "launcher":
						worker.reply(phase, success);
						break;
					case "ready":
						worker.tick();
						break;
				}
				expect(at(worker, "closed").reason).toBe(stage === "ready" ? "expired" : "timeout");
			}
		});
	}

	test("starts the clock at initialization, rejects clock rollback and cannot refresh readiness", () => {
		const { worker, clock } = setup();
		const active = at(worker, "launcher");
		expect(active.deadline).toBe(60_100);
		clock.now = 60_099;
		worker.reply(active, success);
		expect(at(worker, "ready").deadline).toBe(90_099);
		clock.now = 90_098;
		worker.reply(active, success);
		expect(at(worker, "ready").deadline).toBe(90_099);
		clock.now = 1;
		worker.tick();
		expect(at(worker, "closed").reason).toBe("expired");
	});

	test("refuses uncertain evidence without retaining details", () => {
		for (const result of [
			"authenticated-only",
			"included",
			"missing",
			"ambiguous",
			"expired",
			"paid-fallback",
			"billing-unknown",
			null,
			undefined,
			{ detail: "untrusted" },
		]) {
			const { worker } = setup();
			const active = at(worker, "launcher");
			worker.reply(active, result);
			worker.reply(active, success);
			const reason =
				result === "expired"
					? "expired"
					: result === "paid-fallback" || result === "billing-unknown"
						? "billing"
						: "subscription";
			expect(worker.phase).toEqual({ kind: "closed", reason, from: "launcher" });
			expect(JSON.stringify(worker)).not.toContain("untrusted");
		}
	});
});

test("a first claim cannot reset the initialization deadline", () => {
	let now = 100;
	const worker = new OfflineSignIn(1, () => now);
	now = 60_100;
	expect(worker.claim(worker.target.run)).toBe(false);
	expect(at(worker, "closed").reason).toBe("timeout");
});

test("repeated claims check expiry before the next timer tick", async () => {
	for (const stage of ["waiting", "confirm", "launcher", "ready"] as const) {
		const { worker, clock } = setup(stage);
		clock.now = at(worker, stage).deadline;
		expect(worker.claim(worker.target.run)).toBe(false);
		expect(worker.phase).toEqual({
			kind: "closed",
			from: stage,
			reason: stage === "ready" ? "expired" : "timeout",
		});
		await worker.closed;
	}
});
