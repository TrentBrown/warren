import { expect, test } from "@playwright/test";
import { DISPATCH_REASONS, RELAY_FRESHNESS_MS, RELAY_REASONS } from "../../../src/core/wire.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

// warren-25c5ebb1 displayed checks older than a confirmed loss or failed to render.
const { fixture, cases } = harnessCases();
const now = fixture.frozenNowMs;

for (const problem of ["older checks after API loss", "a malformed check time"]) {
	test(`shows unknown permission for ${problem}`, async ({ page }) => {
		const sample = cases.find((row) => row.page.id === "instance");
		const relay = healthSamples(now).scenarios.find((r) => r.dispatch.allowed);
		const api = relay?.paths.find((row) => row.id === "api");
		if (!sample || !relay || !api) throw Error("Missing relay sample");
		if (problem === "older checks after API loss") {
			const [reason, action] = DISPATCH_REASONS.rehearsal;
			relay.dispatch = { allowed: false, validUntil: null, reason, action };
			api.checkedAt = api.lastSuccess = now - 1000;
			api.freshUntil = api.checkedAt + RELAY_FRESHNESS_MS;
			api.state = "failed";
			api.reason = RELAY_REASONS.lost;
		} else {
			Object.assign(api, { checkedAt: { toString: null } });
		}
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), relay } });
		});
		await openCase(page, sample, fixture);
		await expect(page.getByText(/permission unknown/)).toBeVisible();
		await page.evaluate(() => {
			location.hash = "#/dispatch";
		});
		await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Run Kubernetes fixture" })).toHaveCount(0);
	});
}
