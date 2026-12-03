import { describe, expect, test } from "bun:test";
import { ValidationError } from "../../core/errors.ts";
import { parseDeliveryField, validateDeliveryMode } from "./delivery-mode.ts";

const SUPPORTED = { governedDelivery: true };

describe("validateDeliveryMode", () => {
	test("standard and absent modes pass through on every provider", () => {
		for (const deliveryMode of [undefined, "standard" as const]) {
			expect(() =>
				validateDeliveryMode({
					deliveryMode,
					capabilities: {},
					pushTarget: "main",
					defaultBranch: "main",
				}),
			).not.toThrow();
		}
	});

	test("governed is refused when the provider lacks the capability", () => {
		for (const capabilities of [{}, { governedDelivery: false }]) {
			expect(() =>
				validateDeliveryMode({
					deliveryMode: "governed",
					capabilities,
					pushTarget: undefined,
					defaultBranch: "main",
				}),
			).toThrow(ValidationError);
		}
	});

	test("governed is refused when the push target is the default branch", () => {
		expect(() =>
			validateDeliveryMode({
				deliveryMode: "governed",
				capabilities: SUPPORTED,
				pushTarget: "main",
				defaultBranch: "main",
			}),
		).toThrow("default branch");
	});

	test("governed passes for a composed branch or a topic push target", () => {
		for (const pushTarget of [undefined, "feature/topic"]) {
			expect(() =>
				validateDeliveryMode({
					deliveryMode: "governed",
					capabilities: SUPPORTED,
					pushTarget,
					defaultBranch: "main",
				}),
			).not.toThrow();
		}
	});
});

describe("validateDeliveryMode base-ref refusal", () => {
	const governed = { deliveryMode: "governed" as const, capabilities: { governedDelivery: true } };

	test("governed is refused when the push target is its own base ref (existingBranch)", () => {
		expect(() =>
			validateDeliveryMode({
				...governed,
				pushTarget: "topic/x",
				defaultBranch: "main",
				baseRef: "topic/x",
			}),
		).toThrow("its own base ref");
	});

	test("a governed continuation on targetBranch with a distinct base ref passes", () => {
		expect(() =>
			validateDeliveryMode({
				...governed,
				pushTarget: "topic/x",
				defaultBranch: "main",
				baseRef: "release",
			}),
		).not.toThrow();
	});

	test("a standard existing-branch dispatch is unaffected", () => {
		expect(() =>
			validateDeliveryMode({
				deliveryMode: "standard",
				capabilities: {},
				pushTarget: "topic/x",
				defaultBranch: "main",
				baseRef: "topic/x",
			}),
		).not.toThrow();
	});
});

describe("parseDeliveryField", () => {
	test("absent or null is standard (undefined)", () => {
		expect(parseDeliveryField({})).toBeUndefined();
		expect(parseDeliveryField({ delivery: null })).toBeUndefined();
	});

	test("accepts exactly { mode }", () => {
		expect(parseDeliveryField({ delivery: { mode: "governed" } })).toBe("governed");
		expect(parseDeliveryField({ delivery: { mode: "standard" } })).toBe("standard");
	});

	test("refuses non-objects, unknown keys and unknown modes", () => {
		for (const delivery of ["governed", [], { mode: "governed", x: 1 }, { mode: "nope" }, {}]) {
			expect(() => parseDeliveryField({ delivery })).toThrow(ValidationError);
		}
	});
});
