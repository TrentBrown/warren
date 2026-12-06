import { describe, expect, test } from "bun:test";
import {
	buildEnvSecretPattern,
	buildPersistedEnvSecretPattern,
	REDACTED_MARKER,
	scrubPersistedPayload,
	scrubSecrets,
} from "./event-scrub.ts";

// Fabricated values. None is a real credential.
const SUBSCRIPTION_TOKEN = "sk-ant-oat01-AAAAbbbbCCCCddddEEEEffff0000111122223333";
const ENV_ONLY_SECRET = "opaque-env-credential-0123456789";
const UNKNOWN_SHAPE = "s3cretNoKnownShape42";

describe("scrubPersistedPayload (warren#8)", () => {
	test("redacts a known credential shape in any string of the payload", () => {
		const out = scrubPersistedPayload(
			{ type: "tool_result", content: [{ text: `export TOKEN=${SUBSCRIPTION_TOKEN}` }] },
			null,
		);
		expect(JSON.stringify(out)).not.toContain(SUBSCRIPTION_TOKEN);
		expect(out).toEqual({
			type: "tool_result",
			content: [{ text: `export TOKEN=${REDACTED_MARKER}` }],
		});
	});

	test("redacts URL userinfo and keeps the host", () => {
		const out = scrubPersistedPayload(
			{ message: `fatal: https://x-access-token:${UNKNOWN_SHAPE}@github.com/o/r.git` },
			null,
		);
		expect(out).toEqual({ message: `fatal: ${REDACTED_MARKER}github.com/o/r.git` });
	});

	test("redacts this instance's env secret value by literal match", () => {
		const pattern = buildEnvSecretPattern({ CLAUDE_CODE_OAUTH_TOKEN: ENV_ONLY_SECRET });
		const out = scrubPersistedPayload({ text: `value=${ENV_ONLY_SECRET}` }, pattern);
		expect(out).toEqual({ text: `value=${REDACTED_MARKER}` });
	});

	test("censors a string, number, array, boolean or null under a credential-named key", () => {
		const out = scrubPersistedPayload(
			{
				input: {
					headers: { Authorization: `Bearer ${UNKNOWN_SHAPE}`, "x-api-key": UNKNOWN_SHAPE },
					password: UNKNOWN_SHAPE,
					access_token: 1234567890123,
					secret: [UNKNOWN_SHAPE],
					apiKey: true,
					refresh_token: null,
				},
			},
			null,
		);
		expect(JSON.stringify(out)).not.toContain(UNKNOWN_SHAPE);
		expect(JSON.stringify(out)).not.toContain("1234567890123");
		expect(out).toEqual({
			input: {
				headers: { Authorization: REDACTED_MARKER, "x-api-key": REDACTED_MARKER },
				password: REDACTED_MARKER,
				access_token: REDACTED_MARKER,
				secret: REDACTED_MARKER,
				apiKey: REDACTED_MARKER,
				refresh_token: REDACTED_MARKER,
			},
		});
	});

	test("censors an object under a credential-named key, nested opaque values included", () => {
		const out = scrubPersistedPayload(
			{
				token: { value: UNKNOWN_SHAPE },
				authorization: { scheme: "Bearer", credentials: UNKNOWN_SHAPE, commit: { x: 1 } },
			},
			null,
		);
		expect(JSON.stringify(out)).not.toContain(UNKNOWN_SHAPE);
		expect(out).toEqual({
			token: REDACTED_MARKER,
			authorization: {
				scheme: REDACTED_MARKER,
				credentials: REDACTED_MARKER,
				commit: REDACTED_MARKER,
			},
		});
	});

	test("keeps exactly the delivery-authorization fields under authorization", () => {
		const authorization = {
			commit: "0123456789abcdef0123456789abcdef01234567",
			branch: "warren/run-1",
			openPr: true,
			expectedRemoteSha: null,
			authorizedAt: "2026-12-05T00:00:00.000Z",
			token: UNKNOWN_SHAPE,
		};
		const out = scrubPersistedPayload({ authorization, replaces: null }, null);
		expect(out).toEqual({
			authorization: { ...authorization, token: REDACTED_MARKER },
			replaces: null,
		});
	});

	test("still redacts a credential inside a kept authorization field", () => {
		const pattern = buildEnvSecretPattern({ CLAUDE_CODE_OAUTH_TOKEN: ENV_ONLY_SECRET });
		const out = scrubPersistedPayload(
			{
				authorization: {
					branch: `warren/${ENV_ONLY_SECRET}`,
					commit: `x ${SUBSCRIPTION_TOKEN}`,
					openPr: false,
				},
			},
			pattern,
		);
		expect(out).toEqual({
			authorization: {
				branch: `warren/${REDACTED_MARKER}`,
				commit: `x ${REDACTED_MARKER}`,
				openPr: false,
			},
		});
	});

	test("keeps the runtime handles the public projection censors", () => {
		const payload = {
			sandboxId: "sbx-1",
			sandboxRunId: "pod-uid-1",
			bundlePath: "/data/salvage/run-1.bundle",
			salvagePath: "/data/salvage",
		};
		expect(scrubPersistedPayload(payload, null)).toEqual(payload);
		expect(scrubSecrets(payload, null)).toEqual({
			sandboxId: REDACTED_MARKER,
			sandboxRunId: REDACTED_MARKER,
			bundlePath: REDACTED_MARKER,
			salvagePath: REDACTED_MARKER,
		});
	});

	test("leaves the fields stored-event readers classify on unchanged", () => {
		const payloads = [
			{ type: "turn_end", message: { stopReason: "error", errorMessage: "529 overloaded" } },
			{
				type: "result",
				subtype: "success",
				is_error: false,
				total_cost_usd: 0.42,
				usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 5 },
			},
			{ type: "system", subtype: "init", model: "claude-opus-5-5" },
			{ message: 'Executable not found in $PATH: "bwrap"' },
			{ text: "bwrap: setting up uid map: Permission denied" },
			{ message: "reap.provider_error", httpStatus: 529, upstreamBody: '{"type":"error"}' },
		];
		for (const payload of payloads) expect(scrubPersistedPayload(payload, null)).toEqual(payload);
	});

	test("is idempotent, so a reader that scrubs a stored payload again gets the same value", () => {
		const pattern = buildEnvSecretPattern({ CLAUDE_CODE_OAUTH_TOKEN: ENV_ONLY_SECRET });
		const once = scrubPersistedPayload(
			{ text: `${SUBSCRIPTION_TOKEN} ${ENV_ONLY_SECRET}`, token: UNKNOWN_SHAPE },
			pattern,
		);
		expect(scrubPersistedPayload(once, pattern)).toEqual(once);
		expect(scrubSecrets(once, pattern)).toEqual(once);
	});

	test("passes non-object payloads through the string rules", () => {
		expect(scrubPersistedPayload(`Bearer-less ${SUBSCRIPTION_TOKEN}`, null)).toBe(
			`Bearer-less ${REDACTED_MARKER}`,
		);
		expect(scrubPersistedPayload(42, null)).toBe(42);
		expect(scrubPersistedPayload(null, null)).toBeNull();
	});

	test("the stored-row env pattern skips bare origins and keeps every other secret value", () => {
		const env = {
			GITHUB_SERVER_URL: "https://github.com",
			WARREN_BASE_URL: "https://warren.example.com/",
			WARREN_DB_URL: "http://db.internal:5432",
			NOTIFY_URL: "https://hooks.example.invalid/notify/opaque-path-credential-42",
			PROXY_URL: `https://user:${UNKNOWN_SHAPE}@proxy.example`,
			QUERY_URL: "https://api.example.invalid/?key=opaque-query-credential",
			CLAUDE_CODE_OAUTH_TOKEN: ENV_ONLY_SECRET,
		};
		const pattern = buildPersistedEnvSecretPattern(env);
		const text = [
			"https://github.com/o/r/pull/1",
			"https://warren.example.com/runs/1",
			"http://db.internal:5432",
			env.NOTIFY_URL,
			env.PROXY_URL,
			env.QUERY_URL,
			ENV_ONLY_SECRET,
		].join(" ");
		expect(scrubPersistedPayload({ text }, pattern)).toEqual({
			text: [
				"https://github.com/o/r/pull/1",
				"https://warren.example.com/runs/1",
				"http://db.internal:5432",
				REDACTED_MARKER,
				REDACTED_MARKER,
				REDACTED_MARKER,
				REDACTED_MARKER,
			].join(" "),
		});
		// The projection's rule is unchanged: it still redacts the bare origin.
		expect(scrubSecrets({ text: "https://github.com/o/r" }, buildEnvSecretPattern(env))).toEqual({
			text: `${REDACTED_MARKER}/o/r`,
		});
	});

	test("URL userinfo redaction stops at quotes, so embedded JSON text stays valid", () => {
		const json = JSON.stringify({
			a: "http://host:8080",
			b: "c@d",
			url: `https://u:${UNKNOWN_SHAPE}@h`,
		});
		const out = scrubPersistedPayload({ text: json }, null) as { text: string };
		expect(JSON.parse(out.text)).toEqual({
			a: "http://host:8080",
			b: "c@d",
			url: `${REDACTED_MARKER}h`,
		});
	});

	test("a URL password may hold an apostrophe; a double quote ends the match", () => {
		const out = scrubPersistedPayload(
			{ text: `postgres://app:pa'ss${UNKNOWN_SHAPE}@db.internal/app` },
			null,
		);
		expect(out).toEqual({ text: `${REDACTED_MARKER}db.internal/app` });
	});

	test("only scheme://host[:port] counts as a bare origin", () => {
		const env = {
			REDIS_URL: `redis://:${UNKNOWN_SHAPE}`,
			MSSQL_URL: `sqlserver://db.internal;user=sa;password=${UNKNOWN_SHAPE}`,
			IPV6_URL: "http://[::1]:8080",
		};
		const pattern = buildPersistedEnvSecretPattern(env);
		const out = scrubPersistedPayload(
			{ text: `${env.REDIS_URL} ${env.MSSQL_URL} http://[::1]:8080/x` },
			pattern,
		);
		expect(out).toEqual({ text: `${REDACTED_MARKER} ${REDACTED_MARKER} http://[::1]:8080/x` });
	});
});
