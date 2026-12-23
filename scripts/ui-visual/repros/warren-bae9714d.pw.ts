import { expect, test } from "@playwright/test";
import { RELAY_REASONS } from "../../../src/core/wire.ts";
import { harnessCases, openCase } from "../harness.ts";
import { healthSamples } from "../worker-health-fixture.ts";

// warren-bae9714d had only the rehearsal projection. A worker grant is a separate decision.
const { fixture, cases } = harnessCases();
const now = fixture.frozenNowMs;
for (const state of [
	"ready",
	"wrong runtime",
	"missing runtime",
	"contradiction",
	"missing checks",
	"loss",
]) {
	test(`synthetic relay decision ${state}`, async ({ page }) => {
		const sample = cases.find((c) => c.page.id === "instance");
		if (!sample) throw Error("Missing instance");
		const relay = healthSamples(now).valid[2];
		if (!relay) throw Error("Missing healthy relay");
		const open = !["contradiction", "missing checks", "loss"].includes(state);
		relay.dispatch = open
			? {
					allowed: true,
					validUntil: now + 12000,
					reason: "One synthetic relay worker is authorized.",
					action: "Submit the approved fixture once.",
				}
			: {
					allowed: false,
					validUntil: null,
					reason: "Required relay evidence is unavailable.",
					action: "Recheck isolation and both relay paths.",
				};
		if (state === "loss" || state === "missing checks") {
			const api = relay.paths.find((r) => r.id === "api");
			if (!api) throw Error("Missing API");
			Object.assign(api, {
				state: "failed",
				reason: RELAY_REASONS.lost,
				checkedAt: now - 299000,
				lastSuccess: null,
				freshUntil: now + 1000,
			});
		}
		let reads = 0;
		await page.route("**/instance", async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			const response = await route.fetch();
			reads++;
			await route.fulfill({
				response,
				json: {
					...(await response.json()),
					runtime:
						state === "wrong runtime" ? "k8s" : state === "missing runtime" ? undefined : "local",
					authMode: "token",
					relay,
					remoteFixture: open ? fixture.ids.runs.running : undefined,
				},
			});
		});
		await openCase(page, sample, fixture);
		const ready = state === "ready";
		if (state === "loss" || state === "missing checks") {
			await expect(page.getByText("Dispatch locked")).toBeVisible();
			await expect(page.getByText("Kubernetes API · failed")).toBeVisible();
			if (state === "loss") {
				const before = reads;
				await page.clock.setFixedTime(now + 1000);
				await expect(page.getByText("Kubernetes API · stale")).toBeVisible();
				expect(reads).toBe(before);
			}
		} else if (ready) await expect(page.getByText("Dispatch allowed")).toBeVisible();
		else await expect(page.getByText(/Dispatch permission unknown/)).toBeVisible();
		await page.evaluate(() => {
			location.hash = "#/dispatch";
		});
		await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
		const button = page.getByRole("button", { name: "Run Kubernetes fixture" });
		if (ready) await expect(button).toBeVisible();
		else await expect(button).toHaveCount(0);
	});
}
