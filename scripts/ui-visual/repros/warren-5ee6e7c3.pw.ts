import { expect, test } from "@playwright/test";
import { RELAY_REASONS } from "../../../src/core/wire.ts";
import { basicReport } from "../../../src/runtime/remote/relay/evidence.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

// warren-5ee6e7c3 retained permission through paused polls and impossible return histories.
const { fixture, cases } = harnessCases();
const now = fixture.frozenNowMs;
const id = "run_0123456789ab";

for (const view of ["instance", "dispatch"]) {
	const sample = cases.find((row) => row.page.id === view);
	if (!sample) throw Error("Missing worker status case");
	test(`${view} retires permission while offline and waits for a fresh read on reconnect`, async ({
		page,
		context,
	}) => {
		await page.clock.install();
		let wait = false;
		let resumed = false;
		let release = () => {};
		const pending = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			if (wait) {
				resumed = true;
				await pending;
			}
			const response = await route.fetch();
			const relay = basicReport("direct", false, true, now);
			await route.fulfill({
				response,
				json: { ...(await response.json()), relay, remoteFixture: id },
			});
		});
		await openCase(page, sample, fixture);
		const permission =
			view === "dispatch"
				? page.getByRole("button", { name: "Run Kubernetes fixture" })
				: page.getByText("Dispatch allowed");
		await expect(permission).toBeVisible();
		wait = true;
		await context.setOffline(true);
		await page.clock.fastForward(16000);
		await expect(permission).toHaveCount(0);
		if (view === "instance") await expect(page.getByText(/permission unknown/)).toBeVisible();
		await context.setOffline(false);
		await expect.poll(() => resumed).toBe(true);
		await expect(permission).toHaveCount(0);
		release();
		await expect(permission).toBeVisible();
	});
}

test("Instance refuses a newer callback failure mislabeled as stale", async ({ page }) => {
	const sample = cases.find((row) => row.page.id === "instance");
	if (!sample) throw Error("Missing Instance case");
	const { optional: relay } = healthSamples(now);
	const callback = relay.paths.find((p) => p.id === "callback");
	if (!callback) throw Error("Missing callback");
	Object.assign(callback, {
		state: "stale",
		reason: RELAY_REASONS.stale,
		checkedAt: now - 1000,
		lastSuccess: now - 20000,
		freshUntil: now + 299000,
	});
	await page.route("**/instance", async (route) => {
		if (route.request().isNavigationRequest()) return route.continue();
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: { ...(await response.json()), runtime: "local", relay },
		});
	});
	await openCase(page, sample, fixture);
	await expect(page.getByText(/permission unknown/)).toBeVisible();
	await expect(page.getByText("Dispatch allowed")).toHaveCount(0);
});
