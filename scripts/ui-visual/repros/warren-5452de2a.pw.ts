import { expect, test } from "@playwright/test";
import { basicReport } from "../../../src/runtime/remote/relay/evidence.ts";
import { harnessCases, openCase } from "../harness.ts";

// warren-5452de2a identifies the revision where losing the grant hid the attempted run.
const { fixture, cases } = harnessCases();
for (const c of cases.filter((c) => c.page.id === "dispatch" && c.theme === "light")) {
	test.describe(c.name, () => {
		test.use({ viewport: c.size, colorScheme: c.theme });
		test("retain the uncertain submission when admission disappears and changes", async ({
			page,
		}) => {
			const attempted = "run_0123456789ab";
			const replacement = "run_abcdef012345";
			let grant: string | undefined = attempted;
			let submissions = 0;
			await page.route("**/instance", async (route) => {
				if (!grant) return route.abort();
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
			await page.route("**/runs", async (route) => {
				if (route.request().method() !== "POST") return route.continue();
				expect(route.request().postDataJSON()).toEqual({
					placement: "kubernetes",
					runId: attempted,
				});
				submissions++;
				grant = undefined;
				await route.abort();
			});
			// Reconnect in this same tab so the refreshed admission can change again.
			await page.route(/\/events\/stream(?:\?.*)?$/, (route) =>
				route.fulfill({ status: 200, contentType: "application/x-ndjson", body: "" }),
			);
			await openCase(page, c, fixture);
			const button = page.getByRole("button", { name: "Run Kubernetes fixture" });
			await button.click();
			await expect(
				page.getByRole("button", { name: /Run Kubernetes fixture|Submitting…/ }),
			).toBeHidden();
			const warning = page.getByRole("alert").filter({ hasText: "Could not confirm submission" });
			await expect(warning).toContainText(attempted);
			await expect(warning).toContainText("Check run history");
			grant = replacement;
			await expect(button).toBeVisible();
			await expect(page.getByText(/Use a disposable workspace for run_abcdef012345/)).toBeVisible();
			await expect(warning).toContainText(attempted);
			expect(submissions).toBe(1);
		});
	});
}
