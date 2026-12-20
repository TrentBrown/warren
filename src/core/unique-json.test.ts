import { expect, test } from "bun:test";
import { parseRelayJson } from "./wire-runtime.ts";

test("JSON members are unique within each object, including escaped names", () => {
	for (const body of [
		'{"relay":null,"relay":{}}',
		'{"relay":{"dispatch":{},"dispat\\u0063h":{}}}',
		'{"paths":[{"state":"failed","state":"healthy"}]}',
		'{"":1,"":2}',
	])
		expect(() => parseRelayJson(body)).toThrow("ambiguous JSON");
	const valid = [{ state: 'a:"b\\c' }, { state: "d:e" }];
	expect(parseRelayJson(JSON.stringify(valid))).toEqual(valid);
});
