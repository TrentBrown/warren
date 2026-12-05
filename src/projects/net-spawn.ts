/**
 * Credential-aware git spawns for the project clone and refresh paths
 * (warren#6).
 *
 * Both paths authenticate network git through the `GIT_CONFIG_*` `insteadOf`
 * rewrite from `gitCredentialGitEnv`. Git can echo the rewritten URL, with
 * the secret as userinfo, in its failure text, and both paths copy that text
 * into a `ProjectUnavailableError`. The held secret therefore rides beside
 * the credential env (`secrets`), so every spawn that carries the env also
 * scrubs its stderr and its spawn error. One helper serves both paths, so
 * the scrub cannot be applied to one and forgotten in the other.
 */

import { formatError } from "../core/errors.ts";
import { scrubSecretText } from "../observability/event-scrub.ts";
import type { GitSpawnCredential } from "../workspace/git/credential-env.ts";
import { gitCredentialGitEnv } from "../workspace/git/credential-env.ts";
import type { SpawnFn, SpawnOptions, SpawnResult } from "./clone.ts";
import { ProjectUnavailableError } from "./errors.ts";

/** Spawn options plus the held secrets to scrub from the spawn's failure text. */
export type ScrubbedSpawnOptions = SpawnOptions & {
	readonly secrets?: readonly (string | undefined)[];
};

/** The credential env plus its secret; `{}` when there is no credential. */
export type NetEnv = Pick<ScrubbedSpawnOptions, "env" | "secrets">;

/**
 * Build the network env for a credentialed spawn. No credential yields `{}`,
 * so an anonymous public-repo spawn has no `env` key at all, as before.
 */
export function credentialNetEnv(credential: GitSpawnCredential | undefined): NetEnv {
	const env = gitCredentialGitEnv(credential);
	return Object.keys(env).length > 0 ? { env, secrets: [credential?.secret] } : {};
}

/**
 * Spawn, turning a spawn failure into a `ProjectUnavailableError` and
 * scrubbing the held secrets (and every known credential shape) out of both
 * that message and the result's stderr.
 */
export async function trySpawn(
	spawn: SpawnFn,
	cmd: readonly string[],
	opts: ScrubbedSpawnOptions,
): Promise<SpawnResult> {
	const { secrets = [], ...spawnOpts } = opts;
	let result: SpawnResult;
	try {
		result = await spawn(cmd, spawnOpts);
	} catch (err) {
		const message = scrubSecretText(
			`failed to spawn ${cmd.join(" ")}: ${formatError(err)}`,
			secrets,
		);
		// The raw error stays as `cause` only when no credential rode the spawn.
		throw new ProjectUnavailableError(message, secrets.length === 0 ? { cause: err } : {});
	}
	return { ...result, stderr: scrubSecretText(result.stderr, secrets) };
}

/** Trimmed stderr for an error message, capped at 500 characters. */
export function formatStderr(result: SpawnResult): string {
	const trimmed = result.stderr.trim();
	if (trimmed !== "") return trimmed.length <= 500 ? trimmed : `${trimmed.slice(0, 500)}…`;
	return "<no stderr>";
}
