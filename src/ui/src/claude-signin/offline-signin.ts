// In-process exercise only. A target describes a simulated worker, never an
// address to connect to. No work continuation or provider I/O exists here.
export interface SignInTarget {
	readonly operator: string;
	readonly run: string;
	readonly cluster: string;
	readonly namespace: string;
	readonly pod: string;
	readonly uid: string;
	readonly container: string;
}

type StopReason =
	| "target"
	| "lost"
	| "timeout"
	| "cancelled"
	| "expired"
	| "subscription"
	| "billing";
type Step<K extends string> = Readonly<{ kind: K; target: SignInTarget; deadline: number }>;
type Confirmation = Step<"confirm">;
type Launcher = Step<"launcher">;
type ActivePhase = Step<"fresh"> | Step<"waiting"> | Confirmation | Launcher | Step<"ready">;

export type SignInPhase =
	| ActivePhase
	| { readonly kind: "closed"; readonly reason: StopReason; readonly from: ActivePhase["kind"] };

function matches(a: SignInTarget, b: SignInTarget): boolean {
	return (
		a.operator === b.operator &&
		a.run === b.run &&
		a.cluster === b.cluster &&
		a.namespace === b.namespace &&
		a.pod === b.pod &&
		a.uid === b.uid &&
		a.container === b.container
	);
}

// Only a positive fixture for all three checks can yield readiness. Never
// retain or reflect unknown results, even in a refusal.
function refusal(outcome: unknown): StopReason | undefined {
	switch (outcome) {
		case "authenticated-eligible-included-only":
			return undefined;
		case "expired":
			return "expired";
		case "billing-unknown":
		case "paid-fallback":
			return "billing";
		default:
			return "subscription";
	}
}

export class OfflineSignIn {
	readonly target: SignInTarget;
	readonly closed: Promise<void>;
	#release!: () => void;
	#phase: SignInPhase;
	#lastTime: number;
	#now: () => number;
	#observed: SignInTarget | null;

	constructor(sequence: number, now = Date.now) {
		this.target = Object.freeze({
			operator: "demo-operator",
			run: `review-notes-${sequence}`,
			cluster: "demo-cluster",
			namespace: "demo-runs",
			pod: `worker-${sequence}`,
			uid: `demo-pod-${sequence}`,
			container: "agent",
		});
		this.#observed = { ...this.target };
		this.#now = now;
		this.#lastTime = now();
		this.#phase = this.#step("fresh", this.#lastTime + 60_000);
		this.closed = new Promise((resolve) => {
			this.#release = resolve;
		});
	}

	get phase(): SignInPhase {
		return this.#phase;
	}

	claim(run: string | undefined): boolean {
		if (!this.#check() || this.#phase.kind !== "fresh") return false;
		if (run !== this.target.run) {
			this.#close("target");
			return false;
		}
		this.#phase = this.#step("waiting", this.#phase.deadline);
		return true;
	}

	// A step's object identity is its single-use, non-serializable authority.
	// A copy, an earlier step or a step from another instance cannot advance it.
	#step<K extends string>(kind: K, deadline: number): Step<K> {
		return Object.freeze({ kind, deadline, target: this.target });
	}

	request(): void {
		const phase = this.#phase;
		if (this.#check() && phase.kind === "waiting") {
			this.#phase = this.#step("confirm", phase.deadline);
		}
	}

	confirm(offer: Confirmation): void {
		if (this.#check() && this.#phase.kind === "confirm" && this.#phase === offer) {
			this.#phase = this.#step("launcher", offer.deadline);
		}
	}

	reply(launcher: Launcher, outcome: unknown): void {
		if (!this.#check() || this.#phase.kind !== "launcher" || this.#phase !== launcher) return;
		const reason = refusal(outcome);
		if (reason) this.#close(reason);
		else this.#phase = this.#step("ready", this.#lastTime + 30_000);
	}

	observe(current: SignInTarget | null): void {
		if (this.#phase.kind === "closed") return;
		this.#observed = current;
		this.#check();
	}

	tick(): void {
		this.#check();
	}

	cancel(): void {
		if (this.#check()) this.#close("cancelled");
	}

	#check(): boolean {
		const phase = this.#phase;
		if (phase.kind === "closed") return false;
		const now = this.#now();
		// A delayed action cannot change an already elapsed deadline into
		// cancellation, loss or replacement before the next timer tick.
		if (
			!Number.isSafeInteger(now) ||
			now < this.#lastTime ||
			!Number.isSafeInteger(phase.deadline) ||
			now >= phase.deadline
		) {
			this.#close(phase.kind === "ready" ? "expired" : "timeout");
		} else if (!this.#observed) this.#close("lost");
		else if (!matches(this.target, this.#observed)) this.#close("target");
		else {
			this.#lastTime = now;
			return true;
		}
		return false;
	}

	#close(reason: StopReason): void {
		if (this.#phase.kind === "closed") return;
		this.#observed = null;
		this.#phase = Object.freeze({ kind: "closed", reason, from: this.#phase.kind });
		this.#release();
	}
}
