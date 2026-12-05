/**
 * In-pod git runner that cannot leak the push credential (warren#6).
 *
 * The finalize and salvage pushes run over an origin temporarily rewritten to
 * carry the token. Git echoes that URL in its output, and a runner that
 * rejects (a spawn failure, a timeout) carries it in the error message. Both
 * reach the finalize result, the salvage notes or the pod log. Wrapping the
 * runner once at each entry point scrubs every result and every rejection,
 * so no call site can forget.
 */

import { scrubSecretError, scrubSecretText } from "../../observability/event-scrub.ts";
import type { FinalizeGitRunner } from "./finalize-collect.ts";

export function scrubbingGit(
	git: FinalizeGitRunner,
	secrets: readonly (string | undefined)[],
): FinalizeGitRunner {
	return async (args, opts) => {
		let res: Awaited<ReturnType<FinalizeGitRunner>>;
		try {
			res = await git(args, opts);
		} catch (err) {
			throw scrubSecretError(err, secrets);
		}
		return {
			...res,
			stdout: scrubSecretText(res.stdout, secrets),
			stderr: scrubSecretText(res.stderr, secrets),
		};
	};
}
