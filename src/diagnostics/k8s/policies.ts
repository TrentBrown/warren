import { readFile, stat } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { LABEL_MANAGED_BY, LABEL_NETWORK, MANAGED_BY_VALUE } from "../../runtime/k8s/pod-spec.ts";

// The snapshot comes from the operator. Reject other selectors instead of
// interpreting an arbitrary deployment's policy as the shipped profile.
const nonempty = z.string().min(1);
const labels = z.record(z.string(), z.string());
const policy = z.object({
	kind: z.literal("NetworkPolicy"),
	metadata: z.object({
		namespace: nonempty,
		name: nonempty,
		deletionTimestamp: z.never().optional(),
	}),
	spec: z.object({
		podSelector: z.object({ matchLabels: labels, matchExpressions: z.array(z.never()).optional() }),
		policyTypes: z.array(nonempty),
	}),
});

export function validatePolicies(input: unknown, namespace: string): void {
	const { items } = z.object({ items: z.array(policy).length(2) }).parse(input);
	function requireSelector(name: string, type: string, expected: Record<string, string>) {
		const match = items.find(
			(item) => item.metadata.namespace === namespace && item.metadata.name === name,
		);
		if (
			!match?.spec.policyTypes.includes(type) ||
			!isDeepStrictEqual(match.spec.podSelector.matchLabels, expected)
		) {
			throw new Error("unexpected policy selector");
		}
	}
	requireSelector("warren-runs-default-deny-ingress", "Ingress", {
		[LABEL_MANAGED_BY]: MANAGED_BY_VALUE,
	});
	requireSelector("warren-runs-restricted-egress", "Egress", { [LABEL_NETWORK]: "restricted" });
}

export async function loadPolicies(file: string, namespace: string) {
	const info = await stat(file);
	if (!info.isFile() || info.size > 1024 * 1024)
		throw new Error("expected a small policy snapshot");
	validatePolicies(JSON.parse(await readFile(file, "utf8")), namespace);
}
