import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { RELAY_REASONS, type RelayReport } from "../../src/core/wire.ts";
import { harnessCases, openCase } from "./harness.ts";
import { healthSamples } from "./worker-health-fixture.ts";

const { fixture, cases } = harnessCases();
for (const c of cases.filter((x) => x.page.id === "instance")) {
	test.describe(c.name, () => {
		test.use({ viewport: c.size, colorScheme: c.theme });
		test("worker health agrees with read-only doctor and retires permission on failure", async ({
			page,
		}) => {
			const now = Date.now();
			const {
				valid: scenarios,
				badScope,
				rejected,
				expired,
				contradictory,
				future,
			} = healthSamples(now);
			let relay: RelayReport | undefined = scenarios[0];
			let requests = 0;
			let partial = false;
			const server = createServer((req, res) => {
				requests++;
				if (
					req.method !== "GET" ||
					req.url !== "/instance" ||
					req.headers.authorization !== "Bearer fixture-secret"
				)
					res.writeHead(403);
				res.end(
					JSON.stringify({
						runtime: "local",
						relay: partial ? undefined : relay,
						private: "private-marker",
					}),
				);
			});
			await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
			try {
				const address = server.address();
				if (!address || typeof address === "string") throw new Error("No test endpoint");
				const doctor = () =>
					promisify(execFile)(
						"bun",
						["--no-env-file", "src/cli/main.ts", "doctor", "relay", "--json"],
						{
							env: {
								PATH: process.env.PATH,
								WARREN_BASE_URL: `http://127.0.0.1:${address.port}`,
								WARREN_API_TOKEN: "fixture-secret",
								WARREN_CLIENT_CONFIG: "/dev/null/unused",
							},
							timeout: 8000,
						},
					).catch((err: { stdout: string }) => err);
				await page.route("**/instance", async (route) => {
					if (route.request().isNavigationRequest()) return route.continue();
					if (!relay) return route.fulfill({ status: 503, body: "private-marker" });
					const response = await route.fetch();
					await route.fulfill({
						response,
						json: {
							...(await response.json()),
							runtime: "local",
							relay: partial ? undefined : relay,
							remoteFixture: relay.dispatch.allowed ? "run_0123456789ab" : undefined,
							private: "private-marker",
						},
					});
				});
				await openCase(page, c, { ...fixture, frozenNowMs: now });
				for (const current of scenarios) {
					relay = current;
					if (current.mode === "disabled")
						await page.getByRole("button", { name: "Workers · disabled" }).click();
					else await page.reload();
					const panel = page.getByRole("region", { name: "External worker health" });
					await expect(panel).toContainText(current.dispatch.reason);
					const cli = JSON.parse((await doctor()).stdout);
					expect(cli.data).toEqual(current);
					const visible = await panel.textContent();
					checkText(visible, current);
					await panel.getByText(/Disposable callback · /).click();
					await expect(panel.getByText(/Diagnostic return only/)).toBeVisible();
					expect(
						await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
					).toBe(true);
				}
				await expect(page.getByText("Dispatch locked")).toBeVisible();
				const dispatch = page.getByRole("button", { name: "Run Kubernetes fixture" });
				await page.evaluate(() => {
					location.hash = "#/dispatch";
				});
				await expect(dispatch).toHaveCount(0);
				await expect(page.getByText(/Submit once/)).toHaveCount(0);
				const invalid = [
					rejected,
					badScope,
					scenarios.at(-1),
					undefined,
					expired,
					contradictory,
					future,
					healthSamples(now + 120000).scenarios.at(-1),
				];
				for (const [index, report] of invalid.entries()) {
					relay = report;
					partial = index === 2;
					await page.evaluate(() => {
						location.hash = "#/instance";
					});
					await expect(page.getByText(/permission unknown/)).toBeVisible();
					await expect(page.getByText("Dispatch allowed")).toHaveCount(0);
					expect((await doctor()).stdout).toContain("permission unknown");
					await page.evaluate(() => {
						location.hash = "#/dispatch";
					});
					await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
					await expect(dispatch).toHaveCount(0);
					partial = false;
					relay = scenarios.at(-1);
					await page.reload();
					await expect(dispatch).toHaveCount(0);
				}
				expect(requests).toBe(scenarios.length + invalid.length);
			} finally {
				server.close();
			}
		});
	});
}

function checkText(visible: string | null, current: RelayReport) {
	for (const row of current.paths)
		for (const field of [row.name, row.state, row.reason, row.check, row.action, row.scope])
			expect(visible).toContain(field);
	expect(visible).not.toContain("private-marker");
}

test("worker status discards oversized, private failure and stalled responses", async ({
	page,
}) => {
	const c = cases.find((c) => c.page.id === "instance");
	if (!c) throw Error("Missing instance case");
	const relay = healthSamples(fixture.frozenNowMs).scenarios.at(-1);
	let mode = "oversize";
	await page.route("**/instance", async (route) => {
		if (route.request().isNavigationRequest()) return route.continue();
		if (mode === "stall") return;
		if (mode === "recover") return route.continue();
		if (mode === "null") return route.fulfill({ contentType: "application/json", body: "null" });
		if (mode === "error") return route.fulfill({ status: 503, body: "private-marker" });
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: {
				...(await response.json()),
				runtime: "local",
				relay,
				private: "private-marker".repeat(6000),
			},
		});
	});
	await openCase(page, c, fixture);
	const unknown = page.getByText(/permission unknown/);
	await expect(unknown).toBeVisible();
	mode = "error";
	await page.reload();
	await expect(unknown).toBeVisible();
	await expect(page.getByText(/private-marker/)).toHaveCount(0);
	mode = "null";
	await page.reload();
	await expect(unknown).toBeVisible();
	mode = "stall";
	await page.reload();
	await expect(page.getByText(/Loading worker status/)).toBeVisible();
	await expect(unknown).toBeVisible({ timeout: 8000 });
	await expect(page.getByText("Dispatch allowed")).toHaveCount(0);
	mode = "recover";
	const refresh = page.getByRole("button", { name: "Refresh worker status" });
	await refresh.focus();
	await page.keyboard.press("Enter");
	await expect(page.getByRole("button", { name: "Workers · disabled" })).toBeVisible();
});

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
