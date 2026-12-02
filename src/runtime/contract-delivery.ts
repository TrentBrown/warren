/**
 * Governed-delivery extension of the finalize seam (docs/design/governed-delivery.md).
 * It is a sibling module of `./contract.ts`, which sits at its file-size budget.
 *
 * A governed intent always carries the legacy `push: false`, so finalize code
 * that predates this field (for example an older K8s agent image) pushes
 * nothing instead of pushing HEAD. Only a backend that understands `delivery`
 * pushes, and it pushes exactly `delivery.commit`.
 */

/** Rides `FinalizeIntent.delivery` for a governed run. */
export interface FinalizeDeliveryIntent {
	readonly mode: "governed";
	/** The operator-authorized commit; absent ⇒ delivery withheld (report HEAD only). */
	readonly commit?: string;
	/** Absent ⇒ no lease; `null` ⇒ create-only; SHA ⇒ pinned remote tip. */
	readonly expectedRemoteSha?: string | null;
}

/** Rides `FinalizeResult.delivery`: what the backend saw and did. */
export interface FinalizeDeliveryResult {
	/** The commit finalize tried to deliver; null when none was authorized. */
	readonly commit: string | null;
	readonly branch: string;
	readonly tree: string | null;
	readonly headAtFinalize: string | null;
	readonly headMatchesCommit: boolean;
	readonly expectedRemoteSha?: string | null;
	readonly delivered: boolean;
	readonly replayed?: boolean;
	readonly error?: string;
}
