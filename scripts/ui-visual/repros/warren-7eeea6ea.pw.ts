import { expect, test } from "@playwright/test";
import { basicReport } from "../../../src/runtime/remote/relay/evidence.ts";
import { harnessCases, openCase } from "../harness.ts";

// warren-7eeea6ea trusted ambiguous status, malformed IDs and uncertain retries.
const { fixture, cases } = harnessCases();
const dispatch = cases.find((c) => c.page.id === "dispatch");
const instance = cases.find((c) => c.page.id === "instance");
if (!dispatch || !instance) throw Error("Missing operator cases");
const id = "run_0123456789ab";

test("Instance refuses a duplicate dispatch decision", async ({ page }) => {
	await page.route("**/instance", async (route) => {
		if (route.request().isNavigationRequest()) return route.continue();
		const response = await route.fetch();
		const relay = basicReport("direct", false, true, fixture.frozenNowMs);
		const locked = basicReport("direct", false, false, fixture.frozenNowMs);
		const body = JSON.stringify({ ...(await response.json()), relay, remoteFixture: id }).replace(
			'"dispatch":',
			`"dispat\\u0063h":${JSON.stringify(locked.dispatch)},"dispatch":`,
		);
		await route.fulfill({ response, body });
	});
	await openCase(page, instance, fixture);
	await expect(page.getByText(/permission unknown/)).toBeVisible();
	await expect(page.getByText("Dispatch allowed")).toHaveCount(0);
});

for (const [name, remoteFixture, allowed] of [
	["object", { id }, true],
	["invalid link", "run_../other", false],
	["wrong prefix", "prj_0123456789ab", true],
] as const) {
	test(`Dispatch ignores malformed fixture ${name}`, async ({ page }) => {
		await page.route("**/instance", async (route) => {
			const response = await route.fetch();
			const relay = basicReport("direct", false, allowed, fixture.frozenNowMs);
			await route.fulfill({ response, json: { ...(await response.json()), relay, remoteFixture } });
		});
		await openCase(page, dispatch, fixture);
		await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
		await expect(page.getByRole("link", { name: "View existing run" })).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Run Kubernetes fixture" })).toHaveCount(0);
	});
}

test("an unconfirmed run cannot be resubmitted on a still-open grant", async ({ page }) => {
	let reads = 0;
	await page.route("**/instance", async (route) => {
		const response = await route.fetch();
		const relay = basicReport("direct", false, true, fixture.frozenNowMs);
		await route.fulfill({
			response,
			json: { ...(await response.json()), relay, remoteFixture: id },
		});
		reads++;
	});
	await page.route("**/runs", (route) =>
		route.request().method() === "POST" ? route.abort() : route.continue(),
	);
	await openCase(page, dispatch, fixture);
	const before = reads;
	const submit = page.getByRole("button", { name: "Run Kubernetes fixture" });
	await submit.click();
	await expect(page.getByRole("alert").filter({ hasText: id })).toContainText("Do not resubmit");
	await expect.poll(() => reads).toBeGreaterThan(before);
	await expect(page.getByText(/Submit once/)).toHaveCount(0);
	await expect(submit).toHaveCount(0);
});
