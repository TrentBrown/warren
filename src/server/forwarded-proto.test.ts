import { describe, expect, test } from "bun:test";
import { applyForwardedProto } from "./forwarded-proto.ts";

function req(headers: Record<string, string>, init: RequestInit = {}): Request {
	return new Request("http://playpen.example.ts.net:8090/github-app/new?x=1", {
		...init,
		headers,
	});
}

describe("applyForwardedProto", () => {
	test("rewrites http to https and keeps host, port, path, and query", () => {
		const out = applyForwardedProto(req({ "x-forwarded-proto": "https" }));
		expect(out.url).toBe("https://playpen.example.ts.net:8090/github-app/new?x=1");
		expect(new URL(out.url).origin).toBe("https://playpen.example.ts.net:8090");
	});

	test("uses the first value of a comma-separated chain, case-insensitively", () => {
		const out = applyForwardedProto(req({ "x-forwarded-proto": "HTTPS, http" }));
		expect(out.url.startsWith("https://")).toBe(true);
	});

	test("returns the same request when the header is absent, unsupported, or matching", () => {
		const absent = req({});
		expect(applyForwardedProto(absent)).toBe(absent);
		const bogus = req({ "x-forwarded-proto": "javascript" });
		expect(applyForwardedProto(bogus)).toBe(bogus);
		const same = req({ "x-forwarded-proto": "http" });
		expect(applyForwardedProto(same)).toBe(same);
	});

	test("preserves method, headers, and body", async () => {
		const out = applyForwardedProto(
			req(
				{
					"x-forwarded-proto": "https",
					"content-type": "application/json",
					authorization: "Bearer t",
				},
				{ method: "POST", body: '{"a":1}' },
			),
		);
		expect(out.method).toBe("POST");
		expect(out.headers.get("authorization")).toBe("Bearer t");
		expect(await out.text()).toBe('{"a":1}');
	});
});
