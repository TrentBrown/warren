// warren-f8b50abd: a contradictory worker report must leave local Dispatch usable.
import { expect, test } from "@playwright/test";
import { DISPATCH_REASONS, RELAY_REASONS } from "../../../src/core/wire.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

const { fixture, cases } = harnessCases();
const now = fixture.frozenNowMs;
for (const scenario of ["runtime object", "short API lifetime", "callback without a record"]) {
	test(`reject impossible worker status — ${scenario}`, async ({ page }) => {
		const sample = cases.find((c) => c.page.id === "instance");
		const callback = scenario === "callback without a record";
		const report = healthSamples(now).valid[callback ? 1 : 2];
		if (!sample || !report) throw Error("Missing status fixture");
		const [reason, action] = callback ? DISPATCH_REASONS.pending : DISPATCH_REASONS.workerOpen;
		report.dispatch = {
			allowed: !callback,
			reason,
			action,
			validUntil: callback ? null : now + 10000,
		};
		for (const p of report.paths) {
			if (callback && p.id === "callback")
				Object.assign(p, {
					state: "healthy",
					reason: RELAY_REASONS.healthy,
					checkedAt: now,
					lastSuccess: now,
					freshUntil: now + 300000,
				});
			if (scenario === "short API lifetime" && p.id === "api") p.freshUntil = now + 60000;
		}
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: {
					...(await response.json()),
					runtime: scenario === "runtime object" ? { name: "local" } : "local",
					authMode: "token",
					remoteFixture: callback ? undefined : fixture.ids.runs.running,
					relay: report,
				},
			});
		});
		await openCase(page, sample, fixture);
		await expect(page.getByText(/Dispatch permission unknown/)).toBeVisible();
		await page.evaluate(() => {
			location.hash = "#/dispatch";
		});
		await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Run Kubernetes fixture" })).toHaveCount(0);
	});
}
