/**
 * The questions-inbox secret screen (docs/design/questions-inbox.md, W4).
 * Every sample is assembled at run time so no realistic credential literal
 * sits in the source (GitHub push protection scans it).
 */

import { describe, expect, test } from "bun:test";
import { QuestionInputRejectedError } from "./errors.ts";
import { SECRET_SAMPLES } from "./secrets.test-helpers.ts";
import { assertNoSecrets, SECRET_PATTERN_CLASSES, secretPatternClass } from "./secrets.ts";

const join = (...parts: string[]): string => parts.join("");

describe("secretPatternClass", () => {
	test("covers the seven GateReeve classes in priority order", () => {
		expect(SECRET_PATTERN_CLASSES.map((c) => c.name)).toEqual([
			"private-key",
			"aws-access-key",
			"github-token",
			"slack-token",
			"provider-api-key",
			"assigned-secret",
			"bearer-credential",
		]);
	});

	for (const [name, sample] of Object.entries(SECRET_SAMPLES)) {
		test(`names ${name} for a sample inside prose`, () => {
			expect(secretPatternClass(`please use ${sample} for this`) as string | null).toBe(name);
		});
	}

	const variants: [string, string][] = [
		...["p", "o", "u", "s", "r"].map((p): [string, string] => [
			"github-token",
			join("gh", p, "_", "x1Y2".repeat(9)),
		]),
		["github-token", join("github", "_pat_", "x".repeat(22))],
		["aws-access-key", join("AK", "IA", "QWERTYUIOPASDFGH")],
		["aws-access-key", join("AS", "IA", "QWERTYUIOPASDFGH")],
		...["a", "b", "p", "r", "s"].map((p): [string, string] => [
			"slack-token",
			join("xo", "x", p, "-", "1234567890-abc"),
		]),
		["provider-api-key", join("s", "k-", "Z".repeat(24))],
		["provider-api-key", join("s", "k-", "ant-", "api03-", "Z".repeat(24))],
		["private-key", join("-----BEGIN ", "RSA PRIVATE", " KEY-----")],
		["private-key", join("-----BEGIN ", "PRIVATE", " KEY-----")],
		["private-key", join("-----BEGIN ", "OPENSSH PRIVATE", " KEY-----")],
	];
	for (const [name, sample] of variants) {
		test(`names ${name} for the variant ${sample.slice(0, 11)}`, () => {
			expect(secretPatternClass(`note: ${sample} end`) as string | null).toBe(name);
		});
	}

	test("passes ordinary notes, including the words token and bearer", () => {
		for (const note of [
			"Retry with the bigger runner, the token budget was fine.",
			"The bearer of this note approves the amendment.",
			"sk- prefixes are short here: sk-abc",
			"",
		]) {
			expect(secretPatternClass(note)).toBeNull();
		}
	});
});

describe("assertNoSecrets", () => {
	test("throws a 422 error naming the field and class, never the value", () => {
		const sample = SECRET_SAMPLES["slack-token"] ?? "";
		let caught: unknown;
		try {
			assertNoSecrets({ note: `see ${sample}` });
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(QuestionInputRejectedError);
		const message = (caught as Error).message;
		expect(message).toContain("note");
		expect(message).toContain("slack-token");
		expect(message).not.toContain(sample);
	});

	test("skips null and undefined fields", () => {
		expect(() => assertNoSecrets({ note: null, body: undefined, key: "answer" })).not.toThrow();
	});
});
