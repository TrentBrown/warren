import { expect, test } from "@playwright/test";
import { RELAY_FRESHNESS_MS, RELAY_REASONS } from "../../../src/core/wire.ts";
import { basicReport } from "../../../src/runtime/remote/relay/evidence.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

// warren-d614aa93 displayed permission despite contradictory instance facts.
const { fixture, cases } = harnessCases();
const now = fixture.frozenNowMs;
const run = "run_0123456789ab";
const instance = cases.find((c) => c.page.id === "instance");
const dispatch = cases.find((c) => c.page.id === "dispatch");
if (!instance || !dispatch) throw Error("Missing instance or dispatch case");

for (const [authMode, remoteFixture] of [
	["public", run],
	["token", "prj_0123456789ab"],
	["token", undefined],
] as const) {
	test(`Instance refuses a direct grant with ${authMode} authentication and fixture ${remoteFixture}`, async ({
		page,
	}) => {
		const relay = basicReport("direct", false, true, now);
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: { ...(await response.json()), runtime: "local", authMode, remoteFixture, relay },
			});
		});
		await openCase(page, instance, fixture);
		await expect(page.getByText("Dispatch allowed")).toHaveCount(0);
		await expect(page.getByText(/permission unknown/)).toBeVisible();
	});
}

test("a public instance cannot offer the direct fixture", async ({ page }) => {
	await page.route("**/instance", async (route) => {
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: {
				...(await response.json()),
				runtime: "local",
				authMode: "public",
				remoteFixture: run,
				relay: basicReport("direct", false, true, now),
			},
		});
	});
	await openCase(page, dispatch, fixture);
	await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Run Kubernetes fixture" })).toHaveCount(0);
});

test("an expired API cannot explain an impossible return order", async ({ page }) => {
	const { optional: relay } = healthSamples(now);
	function observation(id: string, age: number) {
		const row = relay.paths.find((p) => p.id === id);
		if (!row) throw Error("Missing path");
		row.checkedAt = now - age;
		row.lastSuccess = row.checkedAt;
		row.freshUntil = row.checkedAt + RELAY_FRESHNESS_MS;
		return row;
	}
	for (const id of ["relay", "host", "cluster", "overlay"]) observation(id, 3000);
	Object.assign(observation("cloud", 20000), {
		state: "failed",
		lastSuccess: null,
		reason: RELAY_REASONS.identity,
	});
	Object.assign(observation("fixture", 5000), { state: "stale", reason: RELAY_REASONS.stale });
	Object.assign(observation("api", 1000), { state: "failed", reason: RELAY_REASONS.expired });
	await page.route("**/instance", async (route) => {
		if (route.request().isNavigationRequest()) return route.continue();
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: { ...(await response.json()), runtime: "local", authMode: "token", relay },
		});
	});
	await openCase(page, instance, fixture);
	await expect(page.getByText("Relay session · healthy")).toHaveCount(0);
	await expect(page.getByText(/permission unknown/)).toBeVisible();
});
