/**
 * In-pod git runner that cannot leak the push credential (warren#6).
 *
 * The finalize and salvage pushes run over an origin temporarily rewritten to
 * carry the token. Git echoes that URL in its output, and a runner that
 * rejects (a spawn failure, a timeout) carries it in the error message. Both
 * reach the finalize result, the salvage notes or the pod log. The
 * workspace-init clone has the same exposure. Wrapping the
 * runner once at each entry point scrubs every result and every rejection,
 * so no call site can forget.
 */

import { scrubSecretError, scrubSecretText } from "../../observability/event-scrub.ts";

type GitResult = { exitCode: number; stdout: string; stderr: string };

/**
 * Wrap any in-pod git runner (finalize, salvage, workspace-init). Generic over
 * the runner's options so each caller keeps its own runner type.
 */
export function scrubbingGit<O>(
	git: (args: string[], opts?: O) => Promise<GitResult>,
	secrets: readonly (string | undefined)[],
): (args: string[], opts?: O) => Promise<GitResult> {
	return async (args, opts) => {
		let res: GitResult;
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
