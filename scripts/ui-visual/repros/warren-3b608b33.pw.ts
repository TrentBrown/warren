import { expect, test } from "@playwright/test";
import { basicReport } from "../../../src/runtime/remote/relay/evidence.ts";
import { harnessCases, openCase } from "../harness.ts";

// warren-3b608b33 identifies the pre-fix revision for the Dispatch review finding.
const { fixture, cases } = harnessCases();
for (const c of cases.filter(
	(c) => c.page.id === "dispatch" && c.theme === "light" && c.viewport === "desktop",
)) {
	test.use({ viewport: c.size, colorScheme: c.theme });
	test("follow fixture admission changes in an open Dispatch tab", async ({ page }) => {
		let grant: string | undefined = "run_0123456789ab";
		await page.route("**/instance", async (route) => {
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: {
					...(await response.json()),
					remoteFixture: grant,
					relay: basicReport("direct", false, !!grant, fixture.frozenNowMs),
				},
			});
		});
		let connections = 0;
		await page.route(/\/events\/stream(?:\?.*)?$/, async (route) => {
			connections++;
			await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: "" });
		});
		await openCase(page, c, fixture);
		const button = page.getByRole("button", { name: "Run Kubernetes fixture" });
		await expect(button).toBeVisible();
		await expect.poll(() => connections).toBeGreaterThan(0);
		const before = connections;
		grant = undefined;
		await expect.poll(() => connections).toBeGreaterThan(before);
		await expect(button).toBeHidden({ timeout: 5000 });
		grant = "run_abcdef012345";
		await expect(button).toBeVisible();
		await expect(page.getByText(/Use a disposable workspace for run_abcdef012345/)).toBeVisible();
	});
}
