import { expect, test } from "@playwright/test";
import { RELAY_FRESHNESS_MS, RELAY_REASONS, type RelayReport } from "../../../src/core/wire.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

// warren-ee114afd trusted inconsistent return histories in both operator views.
const { fixture, cases } = harnessCases();
const now = fixture.frozenNowMs;

for (const problem of ["newer stale return", "callback before dispatch"]) {
	test(`withholds worker permission for a ${problem}`, async ({ page }) => {
		const sample = cases.find((row) => row.page.id === "instance");
		const relay = healthSamples(now).scenarios.find((r) => r.dispatch.allowed);
		if (!sample || !relay) throw Error("Missing allowed relay example");
		conflict(relay, problem);
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: { ...(await response.json()), relay, remoteFixture: "run_0123456789ab" },
			});
		});
		await openCase(page, sample, fixture);
		await expect.soft(page.getByText(/permission unknown/)).toBeVisible();
		await expect.soft(page.getByText("Dispatch allowed")).toHaveCount(0);
		await page.evaluate(() => {
			location.hash = "#/dispatch";
		});
		await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Run Kubernetes fixture" })).toHaveCount(0);
	});
}

function conflict(relay: RelayReport, problem: string) {
	for (const row of relay.paths) {
		if (problem === "callback before dispatch" && row.id === "callback") {
			row.state = "healthy";
			row.reason = RELAY_REASONS.healthy;
			row.checkedAt = row.lastSuccess = now - 1000;
		} else if (problem === "newer stale return" && row.id === "cloud") {
			row.state = "failed";
			row.reason = RELAY_REASONS.identity;
			row.checkedAt = now - 20000;
		} else if (problem === "newer stale return" && row.id === "fixture") {
			row.state = "stale";
			row.reason = RELAY_REASONS.stale;
			row.checkedAt = now - 15000;
		} else continue;
		row.freshUntil = row.checkedAt + RELAY_FRESHNESS_MS;
	}
}
