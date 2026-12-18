import { expect, test } from "bun:test";
import { freshDemo, outcomes } from "./handoff.ts";

test("the demo offers a fresh worker and exactly one fully covered result", () => {
	for (const key of Object.keys(outcomes)) {
		const { worker } = freshDemo(1);
		expect(worker.phase.kind).toBe("waiting");
		worker.request();
		const offer = worker.phase;
		if (offer.kind !== "confirm") throw new Error("expected confirmation");
		worker.confirm(offer);
		const attempt = worker.phase;
		if (attempt.kind !== "launcher") throw new Error("expected launcher");
		worker.reply(attempt, key);
		expect(worker.phase.kind).toBe(
			key === "authenticated-eligible-included-only" ? "ready" : "closed",
		);
		worker.cancel();
		const next = freshDemo(2).worker;
		expect(next.target.run).not.toBe(worker.target.run);
		expect(next.target.uid).not.toBe(worker.target.uid);
		next.reply(attempt, key);
		expect(next.phase.kind).toBe("waiting");
	}
});
