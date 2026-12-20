import { expect, test } from "@playwright/test";
import { basicReport } from "../../src/runtime/remote/relay/evidence.ts";
import { harnessCases, openCase } from "./harness.ts";

const { fixture, cases } = harnessCases();
for (const c of cases.filter((x) => x.page.id === "dispatch")) {
	test.describe(c.name, () => {
		test.use({ viewport: c.size, colorScheme: c.theme });
		test(`remote fixture selection ${c.viewport} ${c.theme}`, async ({ page }) => {
			const runId = "run_0123456789ab";
			let reads = 0;
			await page.route("**/instance", async (route) => {
				reads++;
				const response = await route.fetch();
				await route.fulfill({
					response,
					json: {
						...(await response.json()),
						remoteFixture: runId,
						relay: basicReport("direct", false, true, fixture.frozenNowMs),
					},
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
			const before = reads;
			await button.click();
			await expect(page.getByText(/Could not confirm submission/)).toBeVisible();
			expect(sent).toEqual({ placement: "kubernetes", runId });
			await expect.poll(() => reads).toBeGreaterThan(before);
		});
	});
}

for (const c of cases.filter((x) => x.page.id === "run-detail")) {
	test.describe(c.name, () => {
		test.use({ viewport: c.size, colorScheme: c.theme });
		test(`worker status and cleanup ${c.viewport} ${c.theme}`, async ({ page }) => {
			let phase = "Pending";
			await page.route(`**/runs/${fixture.ids.runs.running}`, async (route) => {
				if (route.request().isNavigationRequest()) return route.continue();
				const response = await route.fetch();
				const { run } = await response.json();
				const done = phase !== "Pending";
				await route.fulfill({
					response,
					json: {
						run: {
							...run,
							projectId: null,
							remoteFixture: true,
							runtimeBackend: "k8s",
							workerPhase: phase,
							workerUsage: null,
							state: done ? "failed" : "queued",
							startedAt: null,
							reapedAt: phase === "removed" ? new Date().toISOString() : null,
						},
					},
				});
			});
			await openCase(page, c, fixture);
			const status = page.getByRole("region", { name: "Kubernetes worker" });
			await expect(status).toContainText("Pending");
			await expect(status).toContainText("Measurements unavailable");
			await expect(page.getByText(/Workspace ready/i)).toHaveCount(0);
			await expect(page.getByText(/Steering unavailable/)).toBeVisible();
			phase = "Failed";
			await expect(status).toContainText("Cleanup pending", { timeout: 8000 });
			await expect(page.getByRole("button", { name: /Re-run|Continue/ })).toHaveCount(0);
			phase = "removed";
			await expect(status).toContainText("Removal confirmed", { timeout: 8000 });
		});
	});
}

for (const c of cases.filter((x) => x.page.id === "operations" || x.page.id === "runs")) {
	test.describe(c.name, () => {
		test.use({ viewport: c.size, colorScheme: c.theme });
		test(`projectless fixture in ${c.page.id} ${c.viewport} ${c.theme}`, async ({ page }) => {
			await page.route(/\/runs(?:\?.*)?$/, async (route) => {
				if (route.request().isNavigationRequest()) return route.continue();
				const response = await route.fetch();
				const data = await response.json();
				const row = data.runs[0];
				await route.fulfill({
					response,
					json: {
						...data,
						total: 1,
						runs: [
							{
								...row,
								state: "queued",
								startedAt: null,
								endedAt: null,
								projectId: null,
								remoteFixture: true,
								runtimeBackend: "k8s",
								agentName: "warren-synthetic",
								prompt: "Disposable Kubernetes fixture",
								sandboxRunId: null,
								sandboxId: null,
							},
						],
					},
				});
			});
			await openCase(page, c, fixture);
			await expect(page.getByText(/K8s fixture/).first()).toBeAttached();
			await expect(page.getByText(/deleted project|orphaned|awaiting admission/i)).toHaveCount(0);
		});
	});
}
