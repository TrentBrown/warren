import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { instanceApi } from "@/api/client.ts";
import { type RelayReport, safeRelayReport } from "../../../core/wire.ts";

function when(value: number | null) {
	return value === null ? "None" : new Date(value).toISOString();
}

// A failed poll or expired snapshot must retire the old positive indication,
// including while the browser has lost its connection to Warren.
export function useWorkerHealth(input: unknown, updated: number) {
	const [now, setNow] = useState(Date.now);
	const report = safeRelayReport(input);
	const until = Math.min(
		...(report?.paths.map((p) =>
			p.freshUntil && p.freshUntil > report.asOf ? p.freshUntil : Infinity,
		) ?? []),
		report?.dispatch.validUntil ?? Infinity,
	);
	const expires = report ? updated + Math.min(30000, until - report.asOf) : Infinity;
	useEffect(() => {
		if (!Number.isFinite(expires)) return;
		const timer = setTimeout(() => setNow(Date.now()), Math.max(0, expires - Date.now()));
		return () => clearTimeout(timer);
	}, [expires]);
	return Math.max(now, Date.now()) >= expires ? undefined : report;
}

export function useDispatchFacts() {
	const facts = useQuery({
		queryKey: ["instance", "facts"],
		queryFn: ({ signal }) => instanceApi.facts(signal),
		// Recover if a restart interrupted the refresh during reconnect.
		refetchInterval: (query) =>
			query.state.data?.relay && query.state.data.relay.mode !== "disabled"
				? 15000
				: query.state.status === "error"
					? 45000
					: false,
		retry: false,
		staleTime: 0,
	});
	const health = useWorkerHealth(facts.data?.relay, facts.dataUpdatedAt);
	return {
		facts: facts.data,
		fixtureId:
			facts.isSuccess &&
			(facts.data.relay === undefined || health?.mode === "direct" || health?.dispatch.allowed)
				? facts.data.remoteFixture
				: undefined,
	};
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
