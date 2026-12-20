import { expect, test } from "@playwright/test";
import { RELAY_FRESHNESS_MS, RELAY_REASONS } from "../../../src/core/wire.ts";
import { basicReport } from "../../../src/runtime/remote/relay/evidence.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

// warren-276e715c kept impossible permissions and success across a stream restart.
const { fixture, cases } = harnessCases();
const now = fixture.frozenNowMs;
const remoteFixture = "run_0123456789ab";

for (const view of ["instance", "dispatch"]) {
	const sample = cases.find((row) => row.page.id === view);
	if (!sample) throw Error("Missing instance or dispatch case");
	test(`${view} rejects a direct grant outside the local runtime`, async ({ page }) => {
		const relay = basicReport("direct", false, true, now);
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: { ...(await response.json()), runtime: "k8s", remoteFixture, relay },
			});
		});
		await openCase(page, sample, fixture);
		if (view === "instance") {
			await expect(page.getByText("Dispatch allowed")).toHaveCount(0);
			await expect(page.getByText(/permission unknown/)).toBeVisible();
		} else {
			await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
			await expect(page.getByRole("button", { name: "Run Kubernetes fixture" })).toHaveCount(0);
		}
	});

	test(`${view} retires the previous read during a stream restart without browser offline`, async ({
		page,
	}) => {
		const relay =
			view === "instance" ? healthSamples(now).optional : basicReport("direct", false, true, now);
		let resume = () => {};
		let restart = () => {};
		const wait = new Promise<void>((resolve) => {
			resume = resolve;
		});
		const connected = new Promise<void>((resolve) => {
			restart = resolve;
		});
		let connections = 0;
		let refreshing = false;
		let delayed = false;
		await page.route(/\/events\/stream(?:\?.*)?$/, async (route) => {
			if (++connections === 1) await connected;
			else await wait;
			await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: "" });
		});
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			if (delayed) {
				refreshing = true;
				await wait;
			}
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: { ...(await response.json()), runtime: "local", remoteFixture, relay },
			});
		});
		await openCase(page, sample, fixture);
		const old =
			view === "instance"
				? page.getByText("Kubernetes API · healthy")
				: page.getByRole("button", { name: "Run Kubernetes fixture" });
		await expect(old).toBeVisible();
		await expect.poll(() => connections).toBe(1);
		delayed = true;
		restart();
		await expect.poll(() => refreshing).toBe(true);
		await expect(old).toHaveCount(0, { timeout: 1200 });
		resume();
		await expect(old).toBeVisible();
	});
}

for (const id of ["api", "fixture"] as const) {
	test(`Instance rejects inconsistent ${id} history on a locked local rehearsal`, async ({
		page,
	}) => {
		const sample = cases.find((row) => row.page.id === "instance");
		const relay = healthSamples(now).optional;
		const row = relay.paths.find((p) => p.id === id);
		if (!sample || !row) throw Error("Missing sample or row");
		Object.assign(row, {
			checkedAt: now - 1000,
			lastSuccess: now - 20000,
			freshUntil: now - 1000 + RELAY_FRESHNESS_MS,
			state: id === "api" ? "failed" : "stale",
			reason: id === "api" ? RELAY_REASONS.lost : RELAY_REASONS.stale,
		});
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: { ...(await response.json()), runtime: "local", relay },
			});
		});
		await openCase(page, sample, fixture);
		await expect(page.getByText("Relay session · healthy")).toHaveCount(0);
		await expect(page.getByText(/permission unknown/)).toBeVisible();
	});
}
