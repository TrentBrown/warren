import { expect, test } from "@playwright/test";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

// warren-ccbf0255 offered a worker when the old relay reported a positive grant.
// Neither an incompatible runtime nor an otherwise usable local host may do this.
const { fixture, cases } = harnessCases();
for (const runtime of ["local", "k8s"]) {
	test(`rehearsal never offers submission on ${runtime}`, async ({ page }) => {
		const sample = cases.find((row) => row.page.id === "dispatch");
		const relay = healthSamples(fixture.frozenNowMs).scenarios.find((r) => r.dispatch.allowed);
		if (!sample || !relay || relay.mode !== "relay") throw Error("Missing old grant");
		await page.route("**/instance", async (route) => {
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: {
					...(await response.json()),
					runtime,
					relay,
					remoteFixture: fixture.ids.runs.running,
				},
			});
		});
		await openCase(page, sample, fixture);
		await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Run Kubernetes fixture" })).toHaveCount(0);
	});
}
