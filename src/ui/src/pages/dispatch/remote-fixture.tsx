import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { runsApi } from "@/api/client.ts";
import { OperatorOnly } from "@/components/operator-only.tsx";
import { Button } from "@/components/ui/button.tsx";

export function RemoteFixture({ fixture }: { fixture?: { id: string; canSubmit: boolean } }) {
	const navigate = useNavigate();
	const client = useQueryClient();
	const run = useMutation({
		mutationFn: runsApi.createFixture,
		retry: false,
		onError() {
			void client.invalidateQueries({ queryKey: ["instance", "facts"] });
		},
		onSuccess(data) {
			void client.invalidateQueries({ queryKey: ["instance", "facts"] });
			void client.invalidateQueries({ queryKey: ["runs"] });
			navigate(`/runs/${encodeURIComponent(data.run.id)}`);
		},
	});
	// Admission can change independently of a submitted request. Keep the
	// mutation and its attempted ID alive even when the action disappears.
	const uncertain = run.isError && run.variables === fixture?.id;
	const actionId = run.isPending
		? run.variables
		: fixture?.canSubmit && !uncertain
			? fixture.id
			: undefined;
	if (!fixture && !run.isPending && !run.isError) return null;
	return (
		<OperatorOnly>
			<section className="mb-4 flex flex-col items-start gap-2 rounded-md border border-(--color-border) p-3 text-sm">
				<h2 className="font-semibold">Kubernetes test run</h2>
				{actionId ? (
					<>
						<p>
							Use a disposable workspace for {actionId}. The project and prompt below stay local.
							Submit once. If the reply is lost, check the original run in history.
						</p>
						<Button
							type="button"
							variant="outline"
							disabled={run.isPending}
							onClick={() => run.mutate(actionId)}
						>
							{run.isPending ? "Submitting…" : "Run Kubernetes fixture"}
						</Button>
					</>
				) : null}
				{fixture && !fixture.canSubmit && !run.isPending ? (
					<Link className="underline" to={`/runs/${encodeURIComponent(fixture.id)}`}>
						View existing run
					</Link>
				) : null}
				{run.isError ? (
					<p role="alert">
						Could not confirm submission for {run.variables}. Check run history. Do not resubmit.
					</p>
				) : null}
			</section>
		</OperatorOnly>
	);
}
