import { expect, test } from "@playwright/test";
import { harnessCases, openCase } from "./harness.ts";

const { fixture, cases } = harnessCases();
for (const c of cases.filter((x) => x.page.id === "dispatch")) {
	test.describe(c.name, () => {
		test.use({ viewport: c.size, colorScheme: c.theme });
		test(`remote fixture selection ${c.viewport} ${c.theme}`, async ({ page }) => {
			const runId = "run_0123456789ab";
			await page.route("**/instance", async (route) => {
				const response = await route.fetch();
				await route.fulfill({
					response,
					json: { ...(await response.json()), remoteFixture: runId },
				});
			});
			let sent: unknown;
			await page.route("**/runs", async (route) => {
				if (route.request().method() !== "POST") return route.continue();
				sent = route.request().postDataJSON();
				await route.fulfill({ status: 409, json: { error: "locked" } });
			});
			await openCase(page, c, fixture);
			const button = page.getByRole("button", { name: "Run Kubernetes fixture" });
			await expect(button).toBeVisible();
			expect(sent).toBeUndefined();
			await button.click();
			await expect(page.getByText(/Could not confirm submission/)).toBeVisible();
			expect(sent).toEqual({ placement: "kubernetes", runId });
		});
	});
}
