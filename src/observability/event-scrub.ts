/**
 * Event-payload credential scrubber (warren-1cb7 / pl-b82d step 16;
 * relocated from `src/server/handlers/runs/event-projection.ts` in
 * warren-4001 so the reap path can redact provider-error text BEFORE
 * storing it, not only when projecting it to spectators).
 *
 * The warren-cbd8 redaction rules live here, once:
 *
 *   - {@link SECRET_PATTERN} — known credential shapes (PEM blocks,
 *     bearer headers, API-key prefixes, DSN userinfo, JWTs, …).
 *   - {@link SECRET_FIELD_SET} — object keys censored on the key alone
 *     (secret-named fields plus internal runtime handles like
 *     `sandboxId` that the run projection withholds).
 *   - {@link buildEnvSecretPattern} — this instance's own env secrets,
 *     matched by literal value.
 *
 * A scrubbed value is replaced with {@link REDACTED_MARKER} — a visible
 * marker, never a deletion, so a viewer can tell scrubbing happened
 * rather than wondering whether the agent said nothing.
 *
 * **Residual risk, explicitly accepted.** Text that echoes a NOVEL
 * secret — one matching none of the shapes below and absent from this
 * instance's env — lands verbatim. No pattern matcher closes that gap.
 * Read this module as a floor, not as a promise that arbitrary text is
 * safe to expose.
 */

import type { RunDeliveryAuthorization } from "../core/wire-delivery.ts";
import { SECRET_FIELDS } from "./log-redact.ts";

/**
 * What a scrubbed value is replaced with. Lowercase and distinct from
 * pino's `[Redacted]` censor so a marker on the wire is traceable to this
 * module rather than to a log record that leaked into a payload.
 */
export const REDACTED_MARKER = "[redacted]";

/**
 * Field names whose value is censored on sight, reusing the central pino
 * policy. `x-api-key` rides along here rather than in SECRET_FIELDS because
 * pino redact paths can't express the dash — the event scrubber matches on
 * the lowercased key alone, so it can (warren-9bbc). Stored event rows are
 * censored on these keys too ({@link scrubPersistedPayload}, warren#8).
 */
const CREDENTIAL_FIELD_SET = new Set<string>([
	...SECRET_FIELDS.map((f) => f.toLowerCase()),
	"x-api-key",
]);

/**
 * The public projection's censored keys: {@link CREDENTIAL_FIELD_SET} plus
 * runtime handles. Stored rows keep the handles.
 *
 * `sandboxId` rides along for a different reason: it is not a credential,
 * it is an internal runtime handle the run projection already withholds
 * (`REDACTED_RUN_FIELDS`, warren-946f), and system events like
 * `reap.workspace_destroyed` re-leaked it through the transcript
 * (warren-5f59). `sandboxRunId` is the same class of handle —
 * `watchdog.terminal_reconciled` re-leaked it (warren-d8f4), and under
 * `WARREN_RUNTIME=k8s` the value is a real Kubernetes pod UID, not
 * something derivable from the run id. Censoring on the key keeps the
 * handle off the public stream wherever a payload carries it, without
 * dropping the event — the rest of the payload (`archived`, timestamps)
 * is spectator-visible fact.
 *
 * `bundlePath` / `salvagePath` are the third instance of that same pattern
 * (warren-7c1e). `salvagePath` is a `REDACTED_RUN_FIELDS` member — an
 * absolute host filesystem path, the same class as `localPath` — yet three
 * salvage events (`reap.workspace_salvaged`,
 * `reap.workspace_salvage_recorded`, and the intake's own emit) published
 * the identical value to spectators under the name `bundlePath`. A field
 * the run row withholds means nothing while the transcript hands it back.
 * `rescueRef` deliberately stays in the clear: it is a branch name on the
 * project's origin carrying only the already-public run id, and
 * `PUBLIC_RUN_FIELDS` admits it as `salvageRef` for exactly that reason.
 */
const SECRET_FIELD_SET = new Set<string>([
	...CREDENTIAL_FIELD_SET,
	"sandboxid",
	"sandboxrunid",
	"bundlepath",
	"salvagepath",
]);

/**
 * Known credential shapes, compiled as ONE alternation so a payload string
 * is walked once — the scrubber runs per event on a live stream on a
 * single-replica control plane, so per-string cost is the budget.
 *
 * Group 1 is the ONLY capturing group in the whole pattern: the
 * `Authorization: Bearer` prefix, kept so the redaction still reads as a
 * header. Every other alternative must use `(?:…)` or {@link redactMatch}
 * loses that invariant.
 */
const SECRET_PATTERN = new RegExp(
	[
		// PEM blocks — the whole armored body, non-greedy to the matching END.
		String.raw`-----BEGIN[ A-Z]*PRIVATE KEY-----[\s\S]*?-----END[ A-Z]*PRIVATE KEY-----`,
		// `Authorization: Bearer <token>` in a curl line, a header dump, a stack trace.
		String.raw`((?:proxy-)?authorization\s*[:=]\s*"?(?:bearer|basic|token)\s+)[\w.\-+/=~]+`,
		// Anthropic. Must precede the generic `sk-` alternative to win the match.
		String.raw`sk-ant-[\w-]{16,}`,
		// OpenAI-style `sk-` keys, incl. the `sk-proj-` / `sk-svcacct-` prefixes.
		"sk-(?:[A-Za-z0-9]+-)?[A-Za-z0-9_-]{20,}",
		// GitHub personal / OAuth / user-to-server / server-to-server / refresh tokens.
		"gh[pousr]_[A-Za-z0-9]{20,}",
		// GitHub fine-grained PATs.
		"github_pat_[A-Za-z0-9_]{20,}",
		// AWS access key ids — long-lived (AKIA) and STS session (ASIA).
		"(?:AKIA|ASIA)[0-9A-Z]{16}",
		// Slack bot / user / app-level / refresh tokens.
		"xox[baprs]-[A-Za-z0-9-]{10,}",
		// Slack incoming-webhook URLs — the path tail IS the credential.
		String.raw`https://hooks\.slack\.com/services/[A-Za-z0-9]+/[A-Za-z0-9]+/[A-Za-z0-9]+`,
		// Linear personal API keys (warren-9bbc — a `lin_api_` key quoted into
		// a transcript used to sail through every shape above).
		"lin_api_[0-9a-fA-F]{40}",
		// Stripe secret / restricted keys (live AND test — a test key in a
		// transcript is still a credential shape) and webhook-signing secrets.
		"(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}",
		"whsec_[A-Za-z0-9]{16,}",
		// GitLab personal access tokens.
		"glpat-[A-Za-z0-9_-]{20,}",
		// npm access tokens.
		"npm_[A-Za-z0-9]{36}",
		// SendGrid API keys (`SG.` + two base64url segments).
		String.raw`SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}`,
		// Google API keys.
		"AIza[0-9A-Za-z_-]{35}",
		// URL userinfo credentials: `scheme://user:pass@host`. This is where a
		// Postgres DSN (WARREN_DB_URL) hides its password. Anchored on
		// the `:pass@` shape so an ordinary URL without userinfo never matches.
		// Redacted whole (scheme + userinfo + `@`), leaving the host in the clear.
		// A double quote ends the match (warren#8): stored payloads embed JSON
		// text, and `"http://host:8080","b":"c@d"` must not be read as userinfo,
		// or the redaction eats the quotes and breaks the JSON. RFC 3986 never
		// allows a raw `"` in userinfo; an apostrophe it does, so that stays.
		String.raw`\w+://[^\s:@/"]+:[^\s@/"]+@`,
		// Warren run-scoped callback tokens, `wrs1.<runId>.<hex HMAC-SHA256>`
		// (warren-3f97). A bare token printed without a `Bearer` prefix (an
		// `env` dump, an echoed variable) matched no shape above.
		String.raw`wrs1\.[A-Za-z0-9_]+\.[0-9a-f]{64}`,
		// JWTs — three base64url segments joined by dots. Anchored on the `eyJ`
		// header prefix (base64url of `{"`) so a dotted identifier like
		// `foo.bar.baz` is never mistaken for a token.
		String.raw`eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`,
	].join("|"),
	"gi",
);

/**
 * Env var names whose VALUE is a credential on this instance. Matched on
 * the trailing word so a `*_TOKEN` / `*_API_KEY` introduced tomorrow is
 * covered the day it lands; `…_NAME` / `…_PATH` knobs that merely *point*
 * at a secret (`WARREN_K8S_ANTHROPIC_SECRET_NAME`) deliberately fall
 * outside.
 */
const SECRET_ENV_NAME =
	/(?:^|_)(?:TOKEN|SECRET|KEY|PASSWORD|PASSPHRASE|CREDENTIALS?|DSN|URL|URI|CONN)$/i;

/**
 * Env values shorter than this are not redacted. A 4-character token is
 * indistinguishable from ordinary transcript text, and blanket-replacing
 * it would mangle the stream far more visibly than it would protect it.
 */
const MIN_ENV_SECRET_LENGTH = 12;

/** The `[name, value]` env pairs whose value {@link buildEnvSecretPattern} redacts. */
function envSecretEntries(
	env: Readonly<Record<string, string | undefined>>,
): Array<[string, string]> {
	const entries: Array<[string, string]> = [];
	for (const [name, value] of Object.entries(env)) {
		if (value === undefined || value.length < MIN_ENV_SECRET_LENGTH) continue;
		if (SECRET_ENV_NAME.test(name)) entries.push([name, value]);
	}
	return entries;
}

function escapeRegExp(literal: string): string {
	return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Compile the literal-value matcher for this instance's own secrets, or
 * `null` when the env holds none. Pure over an injected env so it is
 * testable without touching `process.env`; the wired path memoizes it
 * ({@link instanceEnvSecretPattern}) because instance env is boot-fixed
 * and recompiling per event would be the one expensive thing here.
 */
export function buildEnvSecretPattern(
	env: Readonly<Record<string, string | undefined>>,
): RegExp | null {
	const values = new Set(envSecretEntries(env).map(([, value]) => value));
	if (values.size === 0) return null;
	// Longest first: when one env value is a prefix of another, the longer
	// one must win the alternation or its tail survives in the clear.
	const alternatives = [...values].sort((a, b) => b.length - a.length).map((v) => escapeRegExp(v));
	return new RegExp(alternatives.join("|"), "g");
}

/**
 * A bare origin: scheme, a DNS or IP host and an optional numeric port,
 * nothing else. It has no userinfo, path, query or parameter, so it has
 * nowhere to carry a credential (`redis://:pw` or `db;password=…` are not
 * bare origins).
 */
const BARE_ORIGIN = /^[a-z][a-z0-9+.-]*:\/\/(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d+)?\/?$/i;

/**
 * The env-value matcher for stored event rows (warren#8):
 * {@link buildEnvSecretPattern} minus values that are a bare origin. A
 * secret-named URL variable often holds a public base such as
 * `GITHUB_SERVER_URL=https://github.com`. Redacting it in storage would
 * permanently turn every PR, unblock and API URL on that host into
 * `[redacted]/…`. A URL value with a path, query or userinfo is still
 * redacted. The projection keeps the broader rule, since it runs per read
 * and loses nothing.
 */
export function buildPersistedEnvSecretPattern(
	env: Readonly<Record<string, string | undefined>>,
): RegExp | null {
	return buildEnvSecretPattern(withoutBareOrigins(env));
}

/**
 * The names (never the values) of the env variables whose values
 * {@link buildPersistedEnvSecretPattern} redacts, sorted. An operator tool
 * reports them so a run without the server's env is visible (warren#18).
 */
export function persistedEnvSecretNames(
	env: Readonly<Record<string, string | undefined>>,
): string[] {
	return envSecretEntries(withoutBareOrigins(env))
		.map(([name]) => name)
		.sort();
}

function withoutBareOrigins(
	env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
	const kept: Record<string, string> = {};
	for (const [name, value] of Object.entries(env)) {
		if (value !== undefined && !BARE_ORIGIN.test(value)) kept[name] = value;
	}
	return kept;
}

let cachedEnvPattern: RegExp | null | undefined;

export function instanceEnvSecretPattern(): RegExp | null {
	if (cachedEnvPattern === undefined) cachedEnvPattern = buildEnvSecretPattern(process.env);
	return cachedEnvPattern;
}

let cachedPersistedEnvPattern: RegExp | null | undefined;

/** {@link buildPersistedEnvSecretPattern} over this instance's env, memoized the same way. */
export function instancePersistedEnvSecretPattern(): RegExp | null {
	if (cachedPersistedEnvPattern === undefined) {
		cachedPersistedEnvPattern = buildPersistedEnvSecretPattern(process.env);
	}
	return cachedPersistedEnvPattern;
}

/** `undefined` for group 1 means some other alternative matched — redact whole. */
function redactMatch(_match: string, authPrefix: string | undefined): string {
	return authPrefix === undefined ? REDACTED_MARKER : `${authPrefix}${REDACTED_MARKER}`;
}

function scrubString(text: string, envPattern: RegExp | null): string {
	const withoutEnvSecrets = envPattern === null ? text : text.replace(envPattern, REDACTED_MARKER);
	return withoutEnvSecrets.replace(SECRET_PATTERN, redactMatch);
}

/**
 * Held literals shorter than this are left alone. A real git credential is
 * far longer; a short value would mangle ordinary words in the message.
 */
const MIN_HELD_SECRET_LENGTH = 8;

/**
 * Scrub one free-text message (a failed git command's argv and stderr, a log
 * line) before it is thrown, logged or recorded (warren#6). Applies the same
 * {@link SECRET_PATTERN} as the event scrubber, so URL userinfo
 * (`https://x-access-token:<token>@host`) and the known token shapes are
 * redacted, plus each literal secret the caller holds. The literals catch a
 * credential printed bare in a shape no pattern knows.
 */
export function scrubSecretText(
	text: string,
	literals: readonly (string | undefined)[] = [],
): string {
	const held = literals.filter(
		(value): value is string => value !== undefined && value.length >= MIN_HELD_SECRET_LENGTH,
	);
	return scrubString(text, buildLiteralPattern(held));
}

/**
 * {@link scrubSecretText} over a caught value: a fresh `Error` whose message
 * is the scrubbed message (or `String(value)`). The original is dropped on
 * purpose; keeping it as `cause` would carry the secret along.
 */
export function scrubSecretError(
	value: unknown,
	literals: readonly (string | undefined)[] = [],
): Error {
	return new Error(
		scrubSecretText(value instanceof Error ? value.message : String(value), literals),
	);
}

function buildLiteralPattern(values: readonly string[]): RegExp | null {
	if (values.length === 0) return null;
	// Longest first, as in buildEnvSecretPattern: a prefix must not win.
	const alternatives = [...new Set(values)]
		.sort((a, b) => b.length - a.length)
		.map((v) => escapeRegExp(v));
	return new RegExp(alternatives.join("|"), "g");
}

/**
 * Deep-scrub a JSON payload. Strings are pattern-matched; object values
 * under a secret-shaped key are censored on the key alone, so
 * `{ headers: { authorization: "<anything>" } }` is covered even when the
 * value carries no recognizable prefix.
 *
 * `envPattern` is threaded rather than read from module state so the walk
 * stays pure and the corpus test can pin instance-secret behavior.
 */
export function scrubSecrets(value: unknown, envPattern: RegExp | null): unknown {
	return scrubWalk(value, envPattern, SECRET_FIELD_SET, NOTHING_KEPT);
}

/**
 * Scrub an event payload before it is stored (warren#8). `EventsRepo.append`
 * calls it on every row, so no call site can store a credential raw.
 *
 * Credential-only: the same {@link SECRET_PATTERN} shapes and env values as
 * {@link scrubSecrets}, and values under credential-named keys. It differs
 * from the public projection in two ways, both so the stored row stays the
 * operator's full record:
 *
 * - The runtime handles (`sandboxId`, `sandboxRunId`, `bundlePath`,
 *   `salvagePath`) stay. They are not credentials, and the projection still
 *   hides them from spectators.
 * - One audit record survives a credential-named key.
 *   `delivery.authorized` stores `{ authorization: { commit, branch, … } }`
 *   (docs/design/governed-delivery.md). Under `authorization`, a plain
 *   object keeps exactly the {@link RunDeliveryAuthorization} fields when
 *   they hold scalars ({@link KEPT_UNDER_CREDENTIAL_KEY}); every other field
 *   and any other value there is censored, so the exception fails safe.
 *
 * Pass {@link instancePersistedEnvSecretPattern} as `envPattern` in
 * production: the projection's env-value rule minus bare origins.
 *
 * Idempotent: {@link REDACTED_MARKER} matches no shape, so a reader that
 * scrubs a stored payload again (the projection, the provider-error
 * classifier) gets the same text back.
 */
export function scrubPersistedPayload(value: unknown, envPattern: RegExp | null): unknown {
	return scrubWalk(value, envPattern, CREDENTIAL_FIELD_SET, KEPT_UNDER_CREDENTIAL_KEY);
}

/**
 * The non-secret fields of a governed-delivery authorization. `satisfies`
 * makes a field added to or removed from {@link RunDeliveryAuthorization} a
 * compile error here, so this list cannot drift from the record it keeps.
 */
const DELIVERY_AUTHORIZATION_FIELDS = {
	commit: true,
	branch: true,
	openPr: true,
	expectedRemoteSha: true,
	authorizedAt: true,
} satisfies Record<keyof RunDeliveryAuthorization, true>;

/**
 * Stored rows only: under these credential-named keys, a plain object keeps
 * the named fields (scalars, strings still pattern-scrubbed) and censors the
 * rest. Every other credential-named value is censored whole.
 */
const KEPT_UNDER_CREDENTIAL_KEY: ReadonlyMap<string, ReadonlySet<string>> = new Map([
	["authorization", new Set(Object.keys(DELIVERY_AUTHORIZATION_FIELDS))],
]);

const NOTHING_KEPT: ReadonlyMap<string, ReadonlySet<string>> = new Map();

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isScalar(value: unknown): boolean {
	return value === null || (typeof value !== "object" && typeof value !== "function");
}

/** A credential-named value: censored, except the fields {@link KEPT_UNDER_CREDENTIAL_KEY} keeps. */
function censorCredentialValue(
	value: unknown,
	envPattern: RegExp | null,
	kept: ReadonlySet<string> | undefined,
): unknown {
	if (kept === undefined || !isPlainObject(value)) return REDACTED_MARKER;
	const out: Record<string, unknown> = {};
	for (const [key, item] of Object.entries(value)) {
		const keep = kept.has(key) && isScalar(item);
		out[key] = !keep
			? REDACTED_MARKER
			: typeof item === "string"
				? scrubString(item, envPattern)
				: item;
	}
	return out;
}

function scrubWalk(
	value: unknown,
	envPattern: RegExp | null,
	censoredKeys: ReadonlySet<string>,
	keptUnderCredentialKey: ReadonlyMap<string, ReadonlySet<string>>,
): unknown {
	if (typeof value === "string") return scrubString(value, envPattern);
	if (Array.isArray(value)) {
		return value.map((item) => scrubWalk(item, envPattern, censoredKeys, keptUnderCredentialKey));
	}
	if (!isPlainObject(value)) return value;
	const out: Record<string, unknown> = {};
	for (const [key, item] of Object.entries(value)) {
		const lower = key.toLowerCase();
		out[key] = censoredKeys.has(lower)
			? censorCredentialValue(item, envPattern, keptUnderCredentialKey.get(lower))
			: scrubWalk(item, envPattern, censoredKeys, keptUnderCredentialKey);
	}
	return out;
}
