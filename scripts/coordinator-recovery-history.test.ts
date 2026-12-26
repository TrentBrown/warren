import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DECISION, PR } from "./coordinator-recovery-fixture.ts";
import {
	NORMAL,
	neverParked,
	PARENT,
	RUN,
	recover,
	snapshotFixture,
	WF,
} from "./coordinator-recovery-harness.ts";

function references(ledger: ReturnType<typeof snapshotFixture>["ledger"], runId: string) {
	const { lifecycle } = ledger;
	const [prior, current] = lifecycle.parks;
	if (!prior || !current) throw new Error("Expected two fixture parks");
	const context = { ...prior.record.context, runId };
	return {
		correlation: { ...ledger, correlation: [{ workflowId: WF, warrenRunId: runId }] },
		writer: {
			...ledger,
			lifecycle: { ...lifecycle, checkpoint: { ...lifecycle.checkpoint, writer: { runId } } },
		},
		finalization: { ...ledger, lifecycle: { ...lifecycle, hostFinalization: { runId } } },
		prior: {
			...ledger,
			lifecycle: {
				...lifecycle,
				parks: [{ ...prior, record: { ...prior.record, context } }, current],
			},
		},
	};
}

for (const field of ["correlation", "writer", "finalization", "prior"] as const) {
	test(`withholds the current decision for a truncated ${field} run ID`, async () => {
		const { dir, ledger } = snapshotFixture();
		const file = join(dir, WF);
		writeFileSync(file, JSON.stringify(references(ledger, RUN)[field]));
		expect((await recover(dir, PARENT)).report.workflows[0].decision).toEqual(DECISION);

		writeFileSync(file, JSON.stringify(references(ledger, RUN.slice(0, -1))[field]));
		const { report } = await recover(dir, PARENT, [], undefined, 1);
		expect(report.workflows).toEqual([]);
		expect(report.unresolved).toEqual([expect.objectContaining({ workflowId: WF })]);
		expect(JSON.stringify(report)).not.toContain(DECISION.question);
		expect(report.ordinary[0].id).toBe(NORMAL);
	});
}

for (const status of ["recorded-ready-pr", "not-ready"]) {
	test(`retains a validated PR link on unresolved ${status} work without offering a decision`, async () => {
		const { dir, ledger } = snapshotFixture();
		const record = neverParked(ledger, null);
		const workflow = { ...record.workflow, status, pullRequest: { url: PR } };
		writeFileSync(join(dir, WF), JSON.stringify({ ...record, workflow }));
		const { report } = await recover(dir, PARENT, [], undefined, 1);
		expect(report.workflows).toEqual([]);
		expect(report.unresolved).toEqual([
			expect.objectContaining({
				workflowId: WF,
				runId: RUN,
				status,
				prUrl: PR,
				legacy: false,
				reason: expect.stringContaining("park history"),
			}),
		]);
		expect(report.unresolved[0]).not.toHaveProperty("decision");
	});
}

test("never copies a rejected PR link into an unresolved row", async () => {
	const { dir, ledger } = snapshotFixture();
	const record = neverParked(ledger, null);
	const workflow = { ...record.workflow, pullRequest: { url: "https://PRIVATE@example.com/pr" } };
	writeFileSync(join(dir, WF), JSON.stringify({ ...record, workflow }));
	const { report } = await recover(dir, PARENT, [], undefined, 1);
	expect(report.unresolved[0].reason).toContain("Invalid PR URL");
	expect(report.unresolved[0]).not.toHaveProperty("prUrl");
});
