import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { instanceApi } from "@/api/client.ts";
import { instanceRelay, isRunId, type RelayReport } from "../../../core/wire.ts";

function when(value: number | null) {
	return value === null ? "None" : new Date(value).toISOString();
}

// A failed poll or expired snapshot must retire the old positive indication,
// including while the browser has lost its connection to Warren.
export function useWorkerHealth(input: Parameters<typeof instanceRelay>[0], updated: number) {
	const [tick, setTick] = useState(Date.now);
	const now = Math.max(tick, Date.now(), updated);
	const snapshot = instanceRelay(input, now);
	// A new render cannot qualify a report that was in the future when received.
	const report = snapshot && snapshot.asOf <= updated ? snapshot : undefined;
	const until = report?.dispatch.validUntil ?? Infinity;
	const expires = report
		? Math.min(until, updated + Math.min(30000, until - report.asOf))
		: Infinity;
	const next = Math.min(
		expires,
		...(report?.paths.map((p) => (p.freshUntil && p.freshUntil > now ? p.freshUntil : Infinity)) ??
			[]),
	);
	useEffect(() => {
		if (!Number.isFinite(next) || now >= expires) return;
		const timer = setTimeout(() => setTick(Date.now()), Math.max(0, next - Date.now()));
		return () => clearTimeout(timer);
	}, [next, now, expires]);
	return now >= expires ? undefined : report;
}

export function useDispatchFacts() {
	const facts = useQuery({
		queryKey: ["instance", "facts"],
		queryFn: ({ signal }) => instanceApi.facts(signal),
		// Recover if a restart interrupted the refresh during reconnect.
		refetchInterval: (query) =>
			query.state.data?.relay?.mode !== "disabled"
				? 15000
				: query.state.status === "error"
					? 45000
					: false,
		retry: false,
		staleTime: 0,
	});
	const health = useWorkerHealth(facts.data, facts.dataUpdatedAt);
	// Direct profiles also return an ID for an existing run. Only permission
	// from the current report can make that ID a submission target.
	const id = facts.isSuccess && !facts.isPaused && health ? facts.data.remoteFixture : undefined;
	const fixture =
		isRunId(id) &&
		health &&
		(health.mode === "direct" || (health.mode === "relay" && health.dispatch.allowed))
			? { id, canSubmit: health.dispatch.allowed }
			: undefined;
	return { facts: facts.data, fixture };
}

export function WorkerHealth({ report }: { report: RelayReport }) {
	const { dispatch } = report;
	return (
		<section
			aria-label="External worker health"
			className="min-w-0 space-y-3 border-(--color-border) border-t p-4 text-(--color-text-2) text-xs"
		>
			<h3 className="font-semibold text-(--color-text) text-sm">
				External workers · {report.mode}
			</h3>
			<div className="space-y-1">
				<strong className={dispatch.allowed ? "text-(--color-success)" : "text-(--color-text)"}>
					Dispatch {dispatch.allowed ? "allowed" : "locked"}
				</strong>
				<p>
					{dispatch.reason} {dispatch.action}
				</p>
				<p>Recorded status as of {when(report.asOf)}</p>
			</div>
			<p>Expand a check for its scope and next action.</p>
			{report.paths.map((p) => (
				<details key={p.id} className="border-(--color-border) border-t pt-2">
					<summary className="cursor-pointer font-medium text-(--color-text)">
						{p.name} · {p.state}
					</summary>
					<div className="space-y-1 pt-2">
						<p>
							{p.check} · {p.scope}
						</p>
						<p>
							{p.reason} {p.action}
						</p>
						<dl className="space-y-1 font-mono text-xs">
							{(
								[
									["Checked", p.checkedAt],
									["Last success", p.lastSuccess],
									["Fresh until", p.freshUntil],
								] as const
							).map(([label, value]) => (
								<div className="flex flex-wrap justify-between gap-x-2" key={label}>
									<dt>{label}</dt>
									<dd>{when(value)}</dd>
								</div>
							))}
						</dl>
					</div>
				</details>
			))}
		</section>
	);
}
