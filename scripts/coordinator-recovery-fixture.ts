const PARK = `sha256:${"1".repeat(64)}`;
const ADMISSION = `sha256:${"2".repeat(64)}`;
export const CHECKPOINT = `sha256:${"3".repeat(64)}`;
export const PR = "https://github.com/example/demo/pull/1";
export const DECISION = {
	parkId: PARK,
	replacements: 1,
	question: "Continue with the revised plan?",
	options: [{ id: "retry", label: "Retry once" }],
	recommended: { option: "retry", reason: "The fixture is ready." },
};

// GateReeve warren status returns the admission, ordered lifecycle and checkpoint projection.
export function status(
	workflowId: string,
	coordinatorId: string | undefined,
	runs: string[],
	projectId: string,
) {
	const runId = "retained-run";
	const context = { workflowId, runId: runs.at(-1), checkpointId: CHECKPOINT };
	const park = {
		parkId: PARK,
		replacements: 1,
		closed: null,
		answer: null,
		effect: null,
		needsT3: false,
		record: {
			...DECISION,
			context,
			options: DECISION.options.map((option) => ({
				...option,
				authorizes: { kind: "retry", text: "PRIVATE" },
			})),
		},
	};
	const oldId = `sha256:${"4".repeat(64)}`;
	const prior = {
		...park,
		parkId: oldId,
		closed: { reason: "superseded" },
		record: {
			...park.record,
			parkId: oldId,
			context: { ...context, runId: runs[0] },
			question: "PRIVATE",
		},
	};
	return {
		admission: {
			workflowId,
			coordinatorId,
			admissionId: ADMISSION,
			warren: { projectId, instanceId: "fixture" },
			preparation: { authority: { runId, instruction: "PRIVATE" } },
		},
		lifecycle: {
			workflowId,
			admissionId: ADMISSION,
			active: null,
			pending: null,
			cancelled: false,
			checkpoint: { runId, checkpointId: CHECKPOINT },
			workloads: runs.map((runId) => ({ runId, projectId, instanceId: "fixture" })),
			parks: [prior, park],
		},
		workflow: { runId, status: "parked", pullRequest: { url: PR } },
	};
}

export function invalidStatuses(
	ledger: ReturnType<typeof status>,
	other: string,
	run: string,
	normal: string,
) {
	const { admission, lifecycle } = ledger;
	const handback = { workflowId: other, runId: run, checkpointId: CHECKPOINT };
	return [
		undefined,
		"PRIVATE",
		{ ...ledger, workflow: null },
		{ ...ledger, workflowId: other },
		{
			...ledger,
			admission: { ...admission, preparation: undefined },
			workflow: { ...ledger.workflow, runId: "wrong-retained-run", status: "recorded-ready-pr" },
		},
		{
			...ledger,
			admission: { ...admission, preparation: undefined },
			correlation: [
				{ workflowId: admission.workflowId, warrenRunId: run, workflowRunId: "wrong-retained-run" },
			],
		},
		{ ...ledger, workflow: { ...ledger.workflow, handback } },
		{ ...ledger, lifecycle: { ...lifecycle, handback } },
		{
			...ledger,
			lifecycle: { ...lifecycle, workloads: [{ ...lifecycle.workloads[0], workflowId: other }] },
		},
		{ ...ledger, workflow: { ...ledger.workflow, runId: "wrong-retained-run" } },
		{
			...ledger,
			lifecycle: {
				...lifecycle,
				checkpoint: { ...lifecycle.checkpoint, runId: "wrong-retained-run" },
			},
		},
		{ ...ledger, workflow: { ...ledger.workflow, workflowId: other } },
		{
			...ledger,
			workflow: { ...ledger.workflow, handback: { runId: normal, checkpointId: CHECKPOINT } },
		},
		{
			...ledger,
			workflow: {
				...ledger.workflow,
				status: "recorded-ready-pr",
				pullRequest: { url: "unavailable" },
			},
		},
		{ ...ledger, admission: { ...admission, coordinatorId: "crd_000000000002" } },
		{ ...ledger, admission: { ...admission, workflowId: other } },
		{ ...ledger, lifecycle: { ...lifecycle, workflowId: other } },
		{ ...ledger, lifecycle: { ...lifecycle, workloads: [] } },
		{
			...ledger,
			lifecycle: { ...lifecycle, workloads: [{ ...lifecycle.workloads[0], runId: normal }] },
		},
		{ ...ledger, lifecycle: { ...lifecycle, active: normal } },
		{ ...ledger, lifecycle: { ...lifecycle, pending: { requestId: "pending" } } },
	];
}

export function conflicts(ledger: ReturnType<typeof status>, id: string) {
	const { workflowId } = ledger.admission;
	const { lifecycle } = ledger;
	const park = lifecycle.parks.at(-1);
	const context = { workflowId, runId: id, checkpointId: CHECKPOINT };
	const disputed = { ...park, record: { ...park?.record, context } };
	const array = [context];
	return [
		{ ...ledger, lifecycle: { ...lifecycle, handback: array } },
		{ ...ledger, workflow: { ...ledger.workflow, handback: array } },
		{
			...ledger,
			lifecycle: { ...lifecycle, checkpoint: { ...lifecycle.checkpoint, writer: array } },
		},
		{ ...ledger, lifecycle: { ...lifecycle, hostFinalization: array } },
		{
			...ledger,
			lifecycle: {
				...lifecycle,
				workloads: [{ ...lifecycle.workloads[0], delivery: { proof: array } }],
			},
		},
		{ ...ledger, lifecycle: { ...lifecycle, active: id } },
		{ ...ledger, lifecycle: { ...lifecycle, parks: [disputed] } },
		{ ...ledger, lifecycle: { ...lifecycle, parks: { held: disputed } } },
		{ ...ledger, correlation: { event: { workflowId, warrenRunId: id } } },
		{
			...ledger,
			lifecycle: {
				...lifecycle,
				parks: [
					{ ...lifecycle.parks[0], record: { ...lifecycle.parks[0]?.record, context } },
					park,
				],
			},
		},
		{
			...ledger,
			lifecycle: { ...lifecycle, checkpoint: { ...lifecycle.checkpoint, writer: { runId: id } } },
		},
		{ ...ledger, correlation: [{ workflowId, warrenRunId: id }] },
		{ ...ledger, lifecycle: { ...lifecycle, hostFinalization: { runId: id } } },
		{
			...ledger,
			lifecycle: {
				...lifecycle,
				workloads: [{ ...lifecycle.workloads[0], delivery: { proof: { workflowId, runId: id } } }],
			},
		},
		{ ...ledger, lifecycle: { ...lifecycle, handback: context } },
	];
}
