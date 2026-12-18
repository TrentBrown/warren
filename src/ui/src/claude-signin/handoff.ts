import { OfflineSignIn } from "../../../core/offline-signin.ts";

export const outcomes = {
	"authenticated-eligible-included-only": "Included subscription",
	"authenticated-only": "Signed in only",
	missing: "No subscription",
	ambiguous: "Unclear subscription",
	"billing-unknown": "Unclear billing",
	"paid-fallback": "Paid fallback possible",
	expired: "Expired sign-in",
} as const;

export function freshDemo(sequence: number) {
	const worker = new OfflineSignIn(sequence);
	worker.claim(worker.target.run);
	return { worker, sequence };
}
