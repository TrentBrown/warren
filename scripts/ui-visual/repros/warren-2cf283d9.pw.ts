import { expect, test } from "@playwright/test";
import { RELAY_REASONS } from "../../../src/core/wire.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

// warren-2cf283d9 mixed healthy paths with rejection of their only shared record.
const { fixture, cases } = harnessCases();
const instance = cases.find((c) => c.page.id === "instance");
if (!instance) throw Error("Missing instance case");

for (const reason of ["inconsistent", "unconfigured"] as const) {
	test(`Instance withholds healthy paths when the record is ${reason}`, async ({ page }) => {
		const { optional: relay } = healthSamples(fixture.frozenNowMs);
		const host = relay.paths.find((row) => row.id === "host");
		if (!host) throw Error("Missing host check");
		Object.assign(host, {
			state: reason === "inconsistent" ? "failed" : "unconfigured",
			reason: RELAY_REASONS[reason],
			checkedAt: null,
			freshUntil: null,
			lastSuccess: null,
		});
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: { ...(await response.json()), authMode: "token", runtime: "local", relay },
			});
		});
		await openCase(page, instance, fixture);
		await expect(page.getByText("Kubernetes API · healthy")).toHaveCount(0);
		await expect(page.getByText(/permission unknown/)).toBeVisible();
	});
}
