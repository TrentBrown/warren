// Synthetic browser fixtures only. There is no transport or dispatch capability.
interface Target {
	readonly run: string;
	readonly pod: string;
	readonly uid: string;
}

interface Binding extends Target {
	readonly sequence: number;
	readonly attempt: symbol | null;
}

export const outcomes = {
	included: "Included subscription",
	missing: "No subscription",
	ambiguous: "Unclear subscription",
	expired: "Expired sign-in",
} as const;

type Failure = "target" | "subscription" | "expired" | "timeout" | "cancelled";
type Reply = {
	binding: Binding;
	result: "ready" | "subscription" | "expired";
};

// Model the local launcher's only return channel. Project evidence to a closed
// vocabulary before returning to Warren. No provider output crosses the seam.
export function simulateLauncher(binding: Binding, evidence: unknown): Reply {
	if (evidence === "included") return { binding, result: "ready" };
	if (evidence === "expired") return { binding, result: "expired" };
	return { binding, result: "subscription" };
}

type Phase =
	| { kind: "waiting" }
	| { kind: "launcher" | "ready"; deadline: number }
	| { kind: "closed"; reason: Failure };

export interface Demo {
	binding: Binding;
	phase: Phase;
}

export function freshDemo(sequence: number): Demo {
	return {
		binding: {
			sequence,
			attempt: null,
			run: `review-notes-${sequence}`,
			pod: `worker-${sequence}`,
			uid: `demo-pod-${sequence}`,
		},
		phase: { kind: "waiting" },
	};
}

export type Action =
	| { kind: "sign-in" | "cancel" | "tick" | "restart" }
	| { kind: "reply"; reply: Reply };

function matches(a: Target, b: Target): boolean {
	return a.run === b.run && a.pod === b.pod && a.uid === b.uid;
}

function restart(state: Demo, action: Action): Demo {
	return action.kind === "restart" ? freshDemo(state.binding.sequence + 1) : state;
}

function finish(state: Demo, reply: Reply, now: number): Demo {
	const { binding } = state;
	if (reply.binding.attempt !== binding.attempt) return state;
	if (!matches(binding, reply.binding)) {
		return { binding, phase: { kind: "closed", reason: "target" } };
	}
	if (reply.result !== "ready") return { binding, phase: { kind: "closed", reason: reply.result } };
	return { binding, phase: { kind: "ready", deadline: now + 30_000 } };
}

export function advance(
	state: Demo,
	action: Action,
	now: number,
	current: Target = state.binding,
): Demo {
	const { binding, phase } = state;
	const close = (reason: Failure): Demo => ({ binding, phase: { kind: "closed", reason } });
	if (phase.kind === "closed") return restart(state, action);
	if (!matches(binding, current)) return close("target");
	if (phase.kind !== "waiting" && now >= phase.deadline) {
		return close(phase.kind === "launcher" ? "timeout" : "expired");
	}
	if (phase.kind === "ready") return restart(state, action);
	if (action.kind === "cancel") return close("cancelled");
	if (phase.kind === "waiting" && action.kind === "sign-in") {
		// A waiting run cannot issue replies. Only this launch owns the in-memory identity.
		return {
			binding: { ...binding, attempt: Symbol() },
			phase: { kind: "launcher", deadline: now + 60_000 },
		};
	}
	if (phase.kind !== "launcher" || action.kind !== "reply") return state;
	return finish(state, action.reply, now);
}
