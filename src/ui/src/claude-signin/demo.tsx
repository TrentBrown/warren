import { useEffect, useReducer, useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { CardFigure } from "@/components/ui/inventory-card.tsx";
import { freshDemo, outcomes } from "./handoff.ts";
import type { SignInPhase } from "./offline-signin.ts";

const failures = {
	target: "Run or pod changed. Sign-in stopped.",
	lost: "Worker lost. Sign-in stopped.",
	subscription: "Included subscription could not be confirmed.",
	billing: "Paid usage could not be ruled out.",
	expired: "Sign-in expired.",
	timeout: "Sign-in timed out.",
	cancelled: "Sign-in cancelled.",
};

function status(phase: SignInPhase) {
	switch (phase.kind) {
		case "fresh":
		case "waiting":
			return "Awaiting sign-in";
		case "confirm":
			return "Confirm the operator and worker";
		case "launcher":
			return "Waiting for the local launcher";
		case "ready":
			return "Simulated readiness confirmed";
		case "closed":
			return failures[phase.reason];
	}
}

export function Simulation() {
	const [{ worker, sequence }, setDemo] = useState(() => freshDemo(1));
	const [, refresh] = useReducer((n: number) => n + 1, 0);
	const { target, phase } = worker;
	const closed = phase.kind === "closed";
	// Keep disabled controls in place after refusal. Collapsing the launcher
	// can scroll New demo under a repeated click in a short window.
	const step = closed ? phase.from : phase.kind;
	const showLauncher = step === "confirm" || step === "launcher" || step === "ready";

	useEffect(() => () => worker.cancel(), [worker]);
	useEffect(() => {
		if (closed) return;
		const check = () => {
			worker.tick();
			if (worker.phase.kind === "closed") refresh();
		};
		const timer = window.setInterval(check, 1000);
		document.addEventListener("visibilitychange", check);
		return () => {
			window.clearInterval(timer);
			document.removeEventListener("visibilitychange", check);
		};
	}, [worker, closed]);

	function act(action: () => void) {
		action();
		refresh();
	}

	return (
		<main className="mx-auto flex max-w-2xl flex-col gap-5 px-3.5 pt-6 pb-12 text-xs md:px-6">
			<header className="sticky top-0 z-(--z-sticky) flex flex-col gap-2 bg-(--color-bg) py-2">
				<div className="flex items-center gap-3">
					<span className="font-semibold">Warren</span>
					<Badge variant="outline">Offline simulation</Badge>
				</div>
				<p className="text-(--color-text-2)">
					Synthetic data only. No real login, worker or task will start.
				</p>
			</header>
			<section className="space-y-4 rounded-lg border bg-(--color-surface) p-4">
				<div className="space-y-1">
					<p className="text-(--color-text-2)">Trusted Claude thread</p>
					<h1 className="font-semibold text-xl leading-6 tracking-tight">{target.run}</h1>
					<p>
						Fresh Kubernetes pod <CardFigure value={target.pod} /> · UID{" "}
						<CardFigure value={target.uid} />
					</p>
				</div>
				<div role="status" className="space-y-1 border-t pt-4">
					<p className="font-medium font-mono">{status(phase)}</p>
					{phase.kind === "ready" && <p>Valid for 30 seconds. Work stays stopped.</p>}
					{closed && <p>Worker released. Start a fresh demo to try again.</p>}
				</div>
				<div className="flex flex-wrap gap-2">
					<Button disabled={phase.kind !== "waiting"} onClick={() => act(() => worker.request())}>
						Sign in
					</Button>
					<Button variant="outline" disabled={closed} onClick={() => act(() => worker.cancel())}>
						Cancel
					</Button>
					{(closed || phase.kind === "ready") && (
						<Button
							onClick={() => {
								worker.cancel();
								setDemo(freshDemo(sequence + 1));
							}}
						>
							New demo
						</Button>
					)}
				</div>
			</section>
			{showLauncher && (
				<section className="space-y-4 rounded-lg border p-4">
					<h2 className="font-semibold">Simulated trusted local launcher</h2>
					<p>
						Confirm <CardFigure value={target.operator} /> for <CardFigure value={target.run} /> on{" "}
						<CardFigure value={target.pod} /> (UID <CardFigure value={target.uid} />
						). The launcher would connect you directly to unmodified Claude Code in this pod. You
						would sign in there, outside Warren.
					</p>
					<p>
						Cluster <CardFigure value={target.cluster} /> · Namespace{" "}
						<CardFigure value={target.namespace} /> · Container{" "}
						<CardFigure value={target.container} />
					</p>
					<p className="text-(--color-text-2)">
						{closed || phase.kind === "ready" ? (
							"Launcher closed. See the run status above."
						) : (
							<>
								Handoff expires at <CardFigure value={new Date(phase.deadline).toISOString()} />.
							</>
						)}
					</p>
					<Button
						disabled={phase.kind !== "confirm"}
						onClick={() => {
							if (phase.kind === "confirm") act(() => worker.confirm(phase));
						}}
					>
						Confirm handoff
					</Button>
					{step !== "confirm" && (
						<>
							<p>
								Simulate a result. Included subscription means eligible capacity with paid fallback
								excluded.
							</p>
							<div className="flex flex-wrap gap-2">
								{Object.entries(outcomes).map(([key, label]) => (
									<Button
										key={key}
										disabled={phase.kind !== "launcher"}
										variant={key === "authenticated-eligible-included-only" ? "default" : "outline"}
										onClick={() => {
											if (phase.kind === "launcher") act(() => worker.reply(phase, key));
										}}
									>
										{label}
									</Button>
								))}
							</div>
						</>
					)}
				</section>
			)}
			{showLauncher && (
				<div className="flex flex-wrap gap-2">
					<Button
						variant="link"
						disabled={closed}
						onClick={() => act(() => worker.observe({ ...target, uid: "replacement" }))}
					>
						Simulate pod replacement
					</Button>
					<Button variant="link" disabled={closed} onClick={() => act(() => worker.observe(null))}>
						Simulate worker loss
					</Button>
				</div>
			)}
		</main>
	);
}
