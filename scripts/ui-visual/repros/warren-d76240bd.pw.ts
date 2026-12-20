import { expect, test } from "@playwright/test";
import { basicReport } from "../../../src/runtime/remote/relay/evidence.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

// warren-d76240bd is the revision where an unrelated edit revived rejected status.
const { fixture, cases } = harnessCases();
for (const c of cases.filter((c) => c.page.id === "dispatch" && c.theme === "light")) {
	test.describe(c.name, () => {
		test.use({ viewport: c.size, colorScheme: c.theme });
		for (const mode of ["relay", "direct"] as const) {
			test(`a rejected ${mode} grant stays hidden until a new read`, async ({ page }) => {
				const now = fixture.frozenNowMs;
				const direct = basicReport("direct", false, true, now - 60000);
				direct.dispatch.validUntil = now + 60000;
				const future = healthSamples(now + 2000).scenarios.at(-1);
				let reads = 0;
				let refresh = false;
				await page.route("**/instance", async (route) => {
					reads++;
					const response = await route.fetch();
					const relay = refresh
						? basicReport("direct", false, true, now + 3000)
						: mode === "relay"
							? future
							: direct;
					await route.fulfill({
						response,
						json: { ...(await response.json()), relay, remoteFixture: "run_0123456789ab" },
					});
				});
				await openCase(page, c, fixture);
				const button = page.getByRole("button", { name: "Run Kubernetes fixture" });
				expect(reads).toBeGreaterThan(0);
				await expect(button).toHaveCount(0);
				const before = reads;
				await page.clock.setFixedTime(now + 3000);
				await page.getByPlaceholder("What should the agent do?").fill("Local test");
				await expect(button).toHaveCount(0);
				expect(reads).toBe(before);
				refresh = true;
				await page.reload();
				await expect(button).toBeVisible();
				expect(reads).toBeGreaterThan(before);
			});
		}
	});
}
