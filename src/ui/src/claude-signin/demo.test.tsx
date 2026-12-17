import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Simulation } from "./demo.tsx";

describe("Simulation", () => {
	test("starts offline without an open launcher or account inputs", () => {
		const html = renderToStaticMarkup(<Simulation />);
		expect(html).toContain("Offline simulation");
		expect(html).toContain("review-notes-1");
		expect(html).toContain("demo-pod-1");
		expect(html).toContain("Awaiting sign-in");
		expect(html).toContain(">Sign in<");
		expect(html).toContain(">Cancel<");
		expect(html).not.toContain("Included subscription");
		expect(html).not.toMatch(/<(?:form|input|iframe|a|textarea)\b/);
	});
});
