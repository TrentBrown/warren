import { describe, expect, test } from "bun:test";
import { parseConfigFile } from "../warren-config/schema.ts";
import { DEFAULT_STALL_AFTER_MS } from "./attention.ts";
import { createStallThresholdResolver, type StallThresholdSources } from "./stall-threshold.ts";

const MIN = 60_000;

function sources(
	configs: Record<string, unknown>,
	extra: Partial<StallThresholdSources> = {},
): StallThresholdSources {
	return {
		getProject: async (id) => (id in configs ? { localPath: `/p/${id}` } : null),
		loadConfig: async (projectId) => {
			const parsed = parseConfigFile(configs[projectId]);
			return { defaults: parsed.ok ? parsed.value : null };
		},
		...extra,
	};
}

describe("createStallThresholdResolver", () => {
	test("reads attention.stallAfterMinutes and defaults to 20 minutes", async () => {
		const resolve = createStallThresholdResolver(
			sources({
				prj_fast: { attention: { stallAfterMinutes: 5 } },
				prj_plain: {},
				prj_empty_block: { attention: {} },
			}),
		);
		expect(DEFAULT_STALL_AFTER_MS).toBe(20 * MIN);
		expect(await resolve("prj_fast")).toBe(5 * MIN);
		expect(await resolve("prj_plain")).toBe(20 * MIN);
		expect(await resolve("prj_empty_block")).toBe(20 * MIN);
	});

	test("a malformed config, a missing project, a null project and a load error use the default", async () => {
		const resolve = createStallThresholdResolver(
			sources({
				prj_zero: { attention: { stallAfterMinutes: 0 } },
				prj_big: { attention: { stallAfterMinutes: 1441 } },
				prj_frac: { attention: { stallAfterMinutes: 2.5 } },
				prj_unknown_key: { attention: { stallAfter: 3 } },
			}),
		);
		for (const id of ["prj_zero", "prj_big", "prj_frac", "prj_unknown_key", "prj_gone"]) {
			expect(await resolve(id)).toBe(DEFAULT_STALL_AFTER_MS);
		}
		expect(await resolve(null)).toBe(DEFAULT_STALL_AFTER_MS);
		const throwing = createStallThresholdResolver(
			sources(
				{ prj_x: {} },
				{
					loadConfig: async () => {
						throw new Error("clone missing");
					},
				},
			),
		);
		expect(await throwing("prj_x")).toBe(DEFAULT_STALL_AFTER_MS);
	});
});

describe("AttentionConfigSchema", () => {
	test("accepts 1 and 1440 and rejects 0, 1441, fractions and unknown keys", () => {
		for (const ok of [1, 1440]) {
			expect(parseConfigFile({ attention: { stallAfterMinutes: ok } }).ok).toBe(true);
		}
		for (const bad of [
			{ stallAfterMinutes: 0 },
			{ stallAfterMinutes: 1441 },
			{ stallAfterMinutes: 2.5 },
			{ x: 1 },
		]) {
			expect(parseConfigFile({ attention: bad }).ok).toBe(false);
		}
	});
});
