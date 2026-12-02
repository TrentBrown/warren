import { describe, expect, test } from "bun:test";
import { buildEnvSecretPattern, REDACTED_MARKER, scrubSecrets } from "./event-scrub.ts";

// A fabricated value in the `claude setup-token` shape. Not a real credential.
const FAKE_SUBSCRIPTION_TOKEN = "sk-ant-oat01-AAAAbbbbCCCCddddEEEEffff0000111122223333";

describe("scrubSecrets subscription tokens (TrentBrown/warren#1)", () => {
	test("redacts a setup-token by its shape with no env pattern", () => {
		const out = scrubSecrets({ text: `export TOKEN=${FAKE_SUBSCRIPTION_TOKEN} done` }, null);
		expect(JSON.stringify(out)).not.toContain(FAKE_SUBSCRIPTION_TOKEN);
		expect(JSON.stringify(out)).toContain(REDACTED_MARKER);
	});

	test("redacts the instance's CLAUDE_CODE_OAUTH_TOKEN value by literal match", () => {
		const opaque = "opaque-subscription-credential-0123456789";
		const pattern = buildEnvSecretPattern({ CLAUDE_CODE_OAUTH_TOKEN: opaque });
		expect(pattern).not.toBeNull();
		const out = scrubSecrets(["echo", `value=${opaque}`], pattern);
		expect(JSON.stringify(out)).not.toContain(opaque);
		expect(out).toEqual(["echo", `value=${REDACTED_MARKER}`]);
	});
});
