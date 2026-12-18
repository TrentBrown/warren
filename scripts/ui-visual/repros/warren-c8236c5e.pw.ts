import { expect, test } from "@playwright/test";
import { harnessCases, openCase } from "../harness.ts";

// warren-c8236c5e uses the pre-fix revision as the local reproduction key
// for the worker review finding. No external tracker issue was opened.
const { fixture, cases } = harnessCases();
for (const c of cases.filter(
	(c) => c.page.id === "run-detail" && c.theme === "light" && c.viewport === "desktop",
)) {
	test.use({ viewport: c.size, colorScheme: c.theme });
	test("refresh queued count after a fixture finishes during a stream gap", async ({ page }) => {
		let finished = false;
		let connections = 0;
		const id = fixture.ids.runs.running;
		const snapshot = (run: Record<string, unknown>) => ({
			...run,
			id,
			remoteFixture: true,
			runtimeBackend: "k8s",
			projectId: null,
			startedAt: null,
			state: finished ? "failed" : "queued",
			workerPhase: finished ? "removed" : "Pending",
			reapedAt: finished ? new Date().toISOString() : null,
		});
		await page.route(/\/events\/stream(?:\?.*)?$/, async (route) => {
			connections++;
			if (!finished) return route.abort();
			return route.continue();
		});
		await page.route(/\/runs(?:\?.*)?$/, async (route) => {
			const response = await route.fetch();
			const data = await response.json();
			await route.fulfill({
				response,
				json: { ...data, total: 1, runs: [snapshot(data.runs[0])] },
			});
		});
		await page.route(`**/runs/${id}`, async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			const response = await route.fetch();
			const { run } = await response.json();
			await route.fulfill({ response, json: { run: snapshot(run) } });
		});
		await openCase(page, c, fixture);
		const count = page
			.locator("header")
			.getByText("QUEUE", { exact: true })
			.locator("..")
			.locator("span")
			.last();
		await expect(count).toHaveText("1");
		await expect.poll(() => connections).toBeGreaterThan(0);
		const before = connections;
		finished = true;
		await expect.poll(() => connections).toBeGreaterThan(before);
		await expect(page.getByText("Removal confirmed")).toBeVisible({ timeout: 8000 });
		await expect(count).toHaveText("0", { timeout: 5000 });
	});
}
