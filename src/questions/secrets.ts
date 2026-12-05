/**
 * The questions-inbox entry screen for secrets (docs/design/questions-inbox.md,
 * GateReeve AC5).
 *
 * Text a human types into the console, and outcome text a controller posts,
 * is refused when it matches one of these patterns, so a credential is never
 * stored. The classes and expressions match GateReeve's `secretPatternClass`
 * (its tripwire secret content rules plus Bearer credentials), so the
 * GateReeve CLI fallback and this inbox refuse the same notes. Keep the two
 * lists in step when either changes.
 *
 * A refusal names the class, never the matched value.
 */

import { QuestionInputRejectedError } from "./errors.ts";

/** One screened pattern class, in match-priority order. */
export const SECRET_PATTERN_CLASSES = [
	{ name: "private-key", pattern: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/ },
	{ name: "aws-access-key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
	{
		name: "github-token",
		pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})/,
	},
	{ name: "slack-token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
	{ name: "provider-api-key", pattern: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/ },
	{
		name: "assigned-secret",
		pattern:
			/(?:api[_-]?key|secret|passw(?:or)?d|token|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i,
	},
	{ name: "bearer-credential", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/iu },
] as const;

export type SecretPatternClass = (typeof SECRET_PATTERN_CLASSES)[number]["name"];

/** The first pattern class `text` matches, or `null` when it matches none. */
export function secretPatternClass(text: string): SecretPatternClass | null {
	for (const entry of SECRET_PATTERN_CLASSES) {
		if (entry.pattern.test(text)) return entry.name;
	}
	return null;
}

/**
 * Throw a 422 naming the field and the pattern class when any value matches.
 * `fields` maps a field label (for the message) to its text.
 */
export function assertNoSecrets(fields: Readonly<Record<string, string | null | undefined>>): void {
	for (const [field, value] of Object.entries(fields)) {
		if (value === null || value === undefined) continue;
		const match = secretPatternClass(value);
		if (match !== null) {
			throw new QuestionInputRejectedError(
				`${field} matches the secret pattern '${match}'; remove the credential and try again`,
				{ recoveryHint: "Warren never stores text that looks like a credential" },
			);
		}
	}
}
