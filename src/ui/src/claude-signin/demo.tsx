import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { CardFigure } from "@/components/ui/inventory-card.tsx";
import {
	type Action,
	advance,
	type Demo,
	freshDemo,
	outcomes,
	simulateLauncher,
} from "./handoff.ts";

const failures = {
	target: "Run or pod changed. Sign-in stopped.",
	subscription: "Included subscription could not be confirmed.",
	expired: "Sign-in expired.",
	timeout: "Sign-in timed out.",
	cancelled: "Sign-in cancelled.",
};

function status(phase: Demo["phase"]) {
	switch (phase.kind) {
		case "waiting":
			return "Awaiting sign-in";
		case "launcher":
			return "Waiting for the local launcher";
		case "ready":
			return "Simulated readiness confirmed";
		case "closed":
			return failures[phase.reason];
	}
}

export function Simulation() {
	const [state, setState] = useState(() => freshDemo(1));
	const { binding, phase } = state;
	function send(action: Action, current = binding) {
		const now = Date.now();
		setState((previous) =>
			previous.binding === binding ? advance(previous, action, now, current) : previous,
		);
	}

	useEffect(() => {
		if (phase.kind === "closed" || phase.kind === "waiting") return;
		const check = () => {
			const now = Date.now();
			setState((previous) => advance(previous, { kind: "tick" }, now));
		};
		const timer = window.setInterval(check, 1000);
		document.addEventListener("visibilitychange", check);
		return () => {
			window.clearInterval(timer);
			document.removeEventListener("visibilitychange", check);
		};
	}, [phase]);

	// Keep the panel in place after a reply. Collapsing it can scroll another
	// live control under the pointer during a double-click.
	const launched = binding.attempt !== null;
	const finished = phase.kind === "closed" || phase.kind === "ready";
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
					<h1 className="font-semibold text-xl leading-6 tracking-tight">{binding.run}</h1>
					<p>
						Fresh Kubernetes pod <CardFigure value={binding.pod} /> · UID{" "}
						<CardFigure value={binding.uid} />
					</p>
				</div>
				<div role="status" className="space-y-1 border-t pt-4">
					<p className="font-medium font-mono">{status(phase)}</p>
					{phase.kind === "ready" && <p>Valid for 30 seconds. The exercise ends here.</p>}
					{phase.kind === "closed" && <p>Start a fresh demo to try again.</p>}
				</div>
				<div className="flex flex-wrap gap-2">
					<Button disabled={phase.kind !== "waiting"} onClick={() => send({ kind: "sign-in" })}>
						Sign in
					</Button>
					<Button variant="outline" disabled={finished} onClick={() => send({ kind: "cancel" })}>
						Cancel
					</Button>
					{finished && <Button onClick={() => send({ kind: "restart" })}>New demo</Button>}
				</div>
			</section>
			{launched && (
				<section className="space-y-4 rounded-lg border p-4">
					<h2 className="font-semibold">Simulated trusted local launcher</h2>
					<p>
						Check <CardFigure value={binding.run} /> on <CardFigure value={binding.pod} /> (UID{" "}
						<CardFigure value={binding.uid} />
						). The launcher would connect you directly to unmodified Claude Code in this pod. You
						would sign in there, outside Warren.
					</p>
					<p className="text-(--color-text-2)">
						{phase.kind === "launcher"
							? "Simulate a result within 60 seconds or wait for timeout."
							: "Launcher closed. See the run status above."}
					</p>
					<div className="flex flex-wrap gap-2">
						{Object.entries(outcomes).map(([key, label]) => (
							<Button
								key={key}
								disabled={phase.kind !== "launcher"}
								variant={key === "included" ? "default" : "outline"}
								onClick={() => send({ kind: "reply", reply: simulateLauncher(binding, key) })}
							>
								{label}
							</Button>
						))}
					</div>
				</section>
			)}
			{launched && (
				<Button
					variant="link"
					disabled={phase.kind === "closed"}
					onClick={() => send({ kind: "tick" }, { ...binding, uid: "replacement" })}
				>
					Simulate pod replacement
				</Button>
			)}
		</main>
	);
}
