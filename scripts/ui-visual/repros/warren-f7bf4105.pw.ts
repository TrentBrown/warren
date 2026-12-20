import { expect, test } from "@playwright/test";
import { basicReport } from "../../../src/runtime/remote/relay/evidence.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

// warren-f7bf4105 offered a new submission for a replay and trusted mixed status.
const { fixture, cases } = harnessCases();
for (const c of cases.filter((c) => c.page.id === "dispatch")) {
	test.describe(c.name, () => {
		test.use({ viewport: c.size, colorScheme: c.theme });
		test("a direct replay links to the existing run without submitting", async ({ page }) => {
			const id = fixture.ids.runs.running;
			let submissions = 0;
			await page.route("**/runs", async (route) => {
				if (route.request().method() !== "POST") return route.continue();
				submissions++;
				await route.abort();
			});
			let pending = false;
			await page.route("**/instance", async (route) => {
				const response = await route.fetch();
				const relay = basicReport("direct", pending, false, fixture.frozenNowMs);
				await route.fulfill({
					response,
					json: { ...(await response.json()), relay, remoteFixture: id },
				});
			});
			await openCase(page, c, fixture);
			const link = page.getByRole("link", { name: "View existing run" });
			for (const busy of [false, true]) {
				pending = busy;
				if (busy) await page.reload();
				await expect(page.getByRole("heading", { name: "Kubernetes test run" })).toBeVisible();
				await expect(page.getByText(/Submit once/)).toHaveCount(0);
				await expect(page.getByRole("button", { name: "Run Kubernetes fixture" })).toHaveCount(0);
				await expect(link).toHaveAttribute("href", `#/runs/${id}`);
			}
			await link.click();
			await expect(page).toHaveURL(new RegExp(`#/runs/${id}$`));
			expect(submissions).toBe(0);
		});
	});
}

test("Instance rejects a direct grant with a healthy relay session", async ({ page }) => {
	const c = cases.find((c) => c.page.id === "instance");
	if (!c) throw Error("Missing instance case");
	const now = fixture.frozenNowMs;
	const relay = basicReport("direct", false, true, now);
	const session = healthSamples(now)
		.scenarios.at(-1)
		?.paths.find((p) => p.id === "relay");
	if (session?.state !== "healthy") throw Error("Expected healthy relay fixture");
	relay.paths = relay.paths.map((p) => (p.id === "relay" ? session : p));
	await page.route("**/instance", async (route) => {
		if (route.request().isNavigationRequest()) return route.continue();
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: { ...(await response.json()), relay, remoteFixture: "run_0123456789ab" },
		});
	});
	await openCase(page, c, fixture);
	await expect(page.getByText(/permission unknown/)).toBeVisible();
	await expect(page.getByText("Dispatch allowed")).toHaveCount(0);
});
