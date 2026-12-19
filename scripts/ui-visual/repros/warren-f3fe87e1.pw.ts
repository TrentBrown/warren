// warren-f3fe87e1: a settled refusal consumed a grant without removing a pod.
import { expect, test } from "@playwright/test";
import { harnessCases, openCase } from "../harness.ts";

const { fixture, cases } = harnessCases();
for (const c of cases.filter((x) => x.page.id === "run-detail")) {
	test.describe(c.name, () => {
		test.use({ viewport: c.size, colorScheme: c.theme });
		test(`refused creation ${c.viewport} ${c.theme}`, async ({ page }) => {
			await page.route(`**/runs/${fixture.ids.runs.running}`, async (route) => {
				if (route.request().isNavigationRequest()) return route.continue();
				const response = await route.fetch();
				const { run } = await response.json();
				await route.fulfill({
					response,
					json: {
						run: {
							...run,
							projectId: null,
							remoteFixture: true,
							runtimeBackend: "k8s",
							workerPhase: "creation refused",
							state: "failed",
							failureReason: "spawn_failed",
							startedAt: null,
							reapedAt: new Date().toISOString(),
						},
					},
				});
			});
			await openCase(page, c, fixture);
			const status = page.getByRole("region", { name: "Kubernetes worker" });
			await expect(status).toContainText("creation refused");
			await expect(status).toContainText("No pod created");
			await expect(status).not.toContainText("Removal confirmed");
		});
	});
}
