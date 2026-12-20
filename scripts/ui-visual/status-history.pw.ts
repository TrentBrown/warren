import { expect, test } from "@playwright/test";
import { basicReport } from "../../src/runtime/remote/relay/evidence.ts";
import { harnessCases, openCase } from "./harness.ts";

const { fixture, cases } = harnessCases();
function direct() {
	const report = basicReport("direct", false, true);
	report.asOf = fixture.frozenNowMs;
	report.dispatch.validUntil = report.asOf + 30000;
	return { relay: report, remoteFixture: "run_0123456789ab" };
}

test("shared cache retires a grant across views while the next read is pending", async ({
	page,
}) => {
	const c = cases.find((row) => row.page.id === "dispatch");
	if (!c) throw Error("Missing Dispatch case");
	let mode = "open";
	await page.route("**/instance", async (route) => {
		if (route.request().isNavigationRequest()) return route.continue();
		if (mode === "wait") return;
		if (mode === "failed") return route.fulfill({ status: 503, body: "unavailable" });
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), ...direct() } });
	});
	await openCase(page, c, fixture);
	const action = page.getByRole("button", { name: "Run Kubernetes fixture" });
	await expect(action).toBeVisible();
	mode = "failed";
	await page.evaluate(() => {
		location.hash = "#/instance";
	});
	await expect(page.getByText(/permission unknown/)).toBeVisible();
	mode = "wait";
	await page.evaluate(() => {
		location.hash = "#/dispatch";
	});
	await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
	expect(await action.count()).toBe(0);
});

for (const mode of ["oversize", "stall"]) {
	test(`bounded instance read rejects ${mode}`, async ({ page }) => {
		const c = cases.find((row) => row.page.id === "instance");
		if (!c) throw Error("Missing Instance case");
		await openCase(page, c, fixture);
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			if (mode === "stall") return;
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: { ...(await response.json()), ...direct(), padding: "x".repeat(65537) },
			});
		});
		await page.reload();
		if (mode === "stall") await expect(page.getByText(/Loading worker status/)).toBeVisible();
		await expect(page.getByText(/permission unknown/)).toBeVisible({ timeout: 8000 });
		await expect(page.getByText("Dispatch allowed")).toHaveCount(0);
	});
}
