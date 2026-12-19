import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { runsApi } from "@/api/client.ts";
import { OperatorOnly } from "@/components/operator-only.tsx";
import { Button } from "@/components/ui/button.tsx";

export function RemoteFixture({ id }: { id: string }) {
	const navigate = useNavigate();
	const client = useQueryClient();
	const run = useMutation({
		mutationFn: () => runsApi.createFixture(id),
		retry: false,
		onError() {
			void client.invalidateQueries({ queryKey: ["instance", "facts"] });
		},
		onSuccess(data) {
			void client.invalidateQueries({ queryKey: ["runs"] });
			navigate(`/runs/${encodeURIComponent(data.run.id)}`);
		},
	});
	return (
		<OperatorOnly>
			<section className="mb-4 flex flex-col items-start gap-2 rounded-md border border-(--color-border) p-3 text-sm">
				<h2 className="font-semibold">Kubernetes test run</h2>
				<p>
					Use a disposable workspace for {id}. The project and prompt below stay local. Repeating
					this request opens the same run.
				</p>
				<Button
					type="button"
					variant="outline"
					disabled={run.isPending}
					onClick={() => run.mutate()}
				>
					{run.isPending ? "Submitting…" : "Run Kubernetes fixture"}
				</Button>
				{run.isError ? (
					<p role="alert">Could not confirm submission. Check run history before trying again.</p>
				) : null}
			</section>
		</OperatorOnly>
	);
}
