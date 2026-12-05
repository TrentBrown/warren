import { describe, expect, test } from "bun:test";
import { REDACTED_MARKER, scrubSecretText } from "./event-scrub.ts";

const UNKNOWN_SHAPE = "s3cretNoKnownShape42";

describe("scrubSecretText (warren#6)", () => {
	test("redacts URL userinfo and keeps the host", () => {
		const out = scrubSecretText(
			"fatal: unable to access 'https://x-access-token:abc123def@github.com/o/r.git/'",
		);
		expect(out).not.toContain("x-access-token:");
		expect(out).not.toContain("abc123def");
		expect(out).toContain(`${REDACTED_MARKER}github.com/o/r.git/`);
	});

	test("redacts a known token shape printed bare", () => {
		const token = `ghs_${"A".repeat(36)}`;
		expect(scrubSecretText(`token ${token} rejected`)).toBe(`token ${REDACTED_MARKER} rejected`);
	});

	test("redacts a held literal of at least 8 characters wherever it appears", () => {
		const out = scrubSecretText(`auth failed for ${UNKNOWN_SHAPE} (${UNKNOWN_SHAPE})`, [
			UNKNOWN_SHAPE,
		]);
		expect(out).toBe(`auth failed for ${REDACTED_MARKER} (${REDACTED_MARKER})`);
	});

	test("leaves a held literal under 8 characters alone", () => {
		expect(scrubSecretText("a token was refused", ["token"])).toBe("a token was refused");
	});

	test("leaves ordinary text and undefined literals unchanged", () => {
		const text = "error: failed to push some refs to 'https://github.com/o/r.git'";
		expect(scrubSecretText(text, [undefined])).toBe(text);
	});
});
