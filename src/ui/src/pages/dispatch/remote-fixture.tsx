import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { runsApi } from "@/api/client.ts";
import { OperatorOnly } from "@/components/operator-only.tsx";
import { Button } from "@/components/ui/button.tsx";

export function RemoteFixture({ id }: { id: string | undefined }) {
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
	const actionId = run.isPending ? run.variables : id;
	if (!actionId && !run.isError) return null;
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
				{run.isError ? (
					<p role="alert">
						Could not confirm submission for {run.variables}. Check the original run in history. Do
						not resubmit.
					</p>
				) : null}
			</section>
		</OperatorOnly>
	);
}
