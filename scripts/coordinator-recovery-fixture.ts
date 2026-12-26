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
			parks: [{ ...park, closed: { reason: "superseded" }, record: { question: "PRIVATE" } }, park],
		},
		workflow: { runId, status: "parked", pullRequest: { url: PR } },
	};
}
