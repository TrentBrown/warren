// warren-22b22f46 lost independent account status when the API recovered first.
import { expect, test } from "@playwright/test";
import { DISPATCH_REASONS, RELAY_REASONS } from "../../../src/core/wire.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

test("partial relay recovery preserves account status and the worker lock", async ({ page }) => {
	const { fixture, cases } = harnessCases();
	const sample = cases.find((c) => c.page.id === "instance");
	const now = fixture.frozenNowMs;
	const relay = healthSamples(now).valid[2];
	if (!sample || !relay) throw Error("Missing instance");
	const [reason, action] = DISPATCH_REASONS.evidence;
	relay.dispatch = { allowed: false, validUntil: null, reason, action };
	for (const row of relay.paths) {
		if (row.state !== "healthy") continue;
		const at = row.id === "api" ? now : now - 2;
		Object.assign(row, { checkedAt: at, lastSuccess: at, freshUntil: at + 300000 });
		if (row.id !== "cloud" && row.id !== "api")
			Object.assign(row, { state: "stale", reason: RELAY_REASONS.stale });
	}
	await page.route("**/instance", async (route) => {
		if (route.request().isNavigationRequest()) return route.continue();
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: {
				...(await response.json()),
				runtime: "local",
				authMode: "token",
				relay: { ...relay, lastLossAt: now - 1 },
			},
		});
	});
	await openCase(page, sample, fixture);
	for (const text of [
		"Dispatch locked",
		"Kubernetes API · healthy",
		"UpCloud account · healthy",
		"Host isolation · stale",
	])
		await expect(page.getByText(text)).toBeVisible();
});
