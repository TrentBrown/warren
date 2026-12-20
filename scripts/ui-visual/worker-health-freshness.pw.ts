import { expect, test } from "@playwright/test";
import { RELAY_REASONS } from "../../src/core/wire.ts";
import { harnessCases, openCase } from "./harness.ts";
import { healthSamples } from "./worker-health-fixture.ts";

const { fixture, cases } = harnessCases();

test("worker status expires advisory checks while rehearsal remains locked", async ({ page }) => {
	const c = cases.find((c) => c.page.id === "instance");
	if (!c) throw Error("Missing instance case");
	const { optional } = healthSamples(fixture.frozenNowMs);
	await page.route("**/instance", async (route) => {
		if (route.request().isNavigationRequest()) return route.continue();
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: {
				...(await response.json()),
				runtime: "local",
				relay: optional,
				remoteFixture: "run_0123456789ab",
			},
		});
	});
	await openCase(page, c, fixture);
	await expect(page.getByText("UpCloud account · healthy")).toBeVisible();
	await page.clock.setFixedTime(fixture.frozenNowMs + 1500);
	await expect(page.getByText("UpCloud account · stale")).toBeVisible();
	await expect(page.getByText("Dispatch locked")).toBeVisible();
	await page.evaluate(() => {
		location.hash = "#/dispatch";
	});
	await expect(page.getByRole("button", { name: "Run Kubernetes fixture" })).toHaveCount(0);
});

test("ordinary API loss expires at five minutes between polls and only a fresh read restores status", async ({
	page,
}) => {
	const sample = cases.find((c) => c.page.id === "instance");
	if (!sample) throw Error("Missing instance case");
	const now = fixture.frozenNowMs;
	const relay = healthSamples(now).valid.find((r) =>
		r.paths.some((p) => p.id === "api" && p.state === "failed"),
	);
	const api = relay?.paths.find((p) => p.id === "api");
	if (!relay || !api) throw Error("Missing failed API path");
	Object.assign(api, {
		checkedAt: now - 299000,
		lastSuccess: now - 300000,
		freshUntil: now + 1000,
		reason: RELAY_REASONS.lost,
	});
	let reads = 0;
	let recovered = false;
	await page.route("**/instance", async (route) => {
		if (route.request().isNavigationRequest()) return route.continue();
		reads++;
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: {
				...(await response.json()),
				runtime: "local",
				relay: recovered ? healthSamples(now + 1000).valid.at(-1) : relay,
			},
		});
	});
	await openCase(page, sample, fixture);
	await expect(page.getByText("Kubernetes API · failed")).toBeVisible();
	const count = reads;
	await page.clock.setFixedTime(now + 1000);
	await expect(page.getByText("Kubernetes API · stale")).toBeVisible();
	await expect(page.getByText("Dispatch locked")).toBeVisible();
	expect(reads).toBe(count);
	recovered = true;
	await page.reload();
	await expect(page.getByText("Kubernetes API · healthy")).toBeVisible();
	await expect(page.getByText("Worker callback · unverified")).toBeVisible();
	await expect(page.getByText("Dispatch locked")).toBeVisible();
	expect(reads).toBeGreaterThan(count);
});

test("rehearsal shows no cached success while offline or waiting for a fresh read", async ({
	page,
	context,
}) => {
	const sample = cases.find((c) => c.page.id === "instance");
	if (!sample) throw Error("Missing instance case");
	await page.clock.install();
	let offline = false;
	let resumed = false;
	let release = () => {};
	const pending = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route("**/instance", async (route) => {
		if (route.request().isNavigationRequest()) return route.continue();
		if (offline) {
			resumed = true;
			await pending;
		}
		const { optional: relay } = healthSamples(fixture.frozenNowMs);
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: { ...(await response.json()), runtime: "local", relay },
		});
	});
	await openCase(page, sample, fixture);
	const api = page.getByText("Kubernetes API · healthy");
	const locked = page.getByText("Dispatch locked");
	await expect(api).toBeVisible();
	await expect(locked).toBeVisible();
	offline = true;
	await context.setOffline(true);
	await page.clock.fastForward(16000);
	await expect(api).toHaveCount(0);
	await expect(page.getByText(/permission unknown/)).toBeVisible();
	await context.setOffline(false);
	await expect.poll(() => resumed).toBe(true);
	await expect(api).toHaveCount(0);
	release();
	await expect(api).toBeVisible();
	await expect(locked).toBeVisible();
});
