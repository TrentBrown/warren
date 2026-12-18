import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const ui = resolve("src/ui");

test("keeps the offline sign-in fixture out of the production SPA", () => {
	expect(existsSync(resolve(ui, "dist/claude-signin.html"))).toBe(false);
	const assets = resolve(ui, "dist/assets");
	const scripts = readdirSync(assets).filter((file) => file.endsWith(".js"));
	expect(scripts.length).toBeGreaterThan(0);
	for (const file of scripts) {
		expect(readFileSync(resolve(assets, file), "utf8")).not.toContain(
			"Simulated trusted local launcher",
		);
	}
});

test("rehearses sign-in without application traffic", async ({ page }) => {
	// Vite belongs to the UI package. Use the same development entry as the operator.
	const { createServer } = createRequire(resolve(ui, "package.json"))("vite");
	const server = await createServer({
		root: ui,
		server: { host: "127.0.0.1", port: 0, hmr: false },
	});
	try {
		await server.listen();
		const base = server.resolvedUrls.local[0];
		const unexpected: string[] = [];
		await page.route("**/*", (route) => {
			const request = route.request();
			if (
				request.url().startsWith(base) &&
				["document", "script", "stylesheet", "font"].includes(request.resourceType())
			) {
				return route.continue();
			}
			unexpected.push(request.url());
			return route.abort();
		});
		await page.clock.install();
		const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
		const status = page.getByRole("status");
		const launch = async () => {
			await click("Sign in");
			await click("Confirm handoff");
		};
		for (const width of [393, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			for (const colorScheme of ["light", "dark"] as const) {
				await page.emulateMedia({ colorScheme });
				await page.goto(`${base}claude-signin.html`);
				await expect(page.getByText("Offline simulation")).toBeVisible();
				await expect(page.getByRole("heading", { name: "review-notes-1" })).toBeVisible();
				await expect(status).toContainText("Awaiting sign-in");
				// Repeated activation at the original coordinates must not hit Cancel.
				await page.getByRole("button", { name: "Sign in", exact: true }).dblclick();
				await expect(status).toContainText("Confirm the operator and worker");
				await expect(page.getByRole("button", { name: "Included subscription" })).toHaveCount(0);
				const panel = page.locator("section").last();
				for (const field of [
					"demo-operator",
					"review-notes-1",
					"demo-cluster",
					"demo-runs",
					"worker-1",
					"demo-pod-1",
					"agent",
					"Handoff expires at",
				]) {
					await expect(panel).toContainText(field);
				}
				await page.getByRole("button", { name: "Confirm handoff" }).dblclick();
				await expect(status).toContainText("Waiting for the local launcher");
				await expect(
					page.getByRole("heading", { name: "Simulated trusted local launcher" }),
				).toBeVisible();
				await expect(page.getByText(/unmodified Claude Code/)).toContainText("demo-pod-1");
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
					width,
				);
				await expect(page.locator("a, input, textarea, iframe, form")).toHaveCount(0);
				const { violations } = await new AxeBuilder({ page }).analyze();
				expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
					[],
				);
				await click("Included subscription");
				await expect(status).toContainText("Simulated readiness confirmed");
				await page.clock.fastForward(30_100);
				await expect(status).toContainText("expired");
				await click("New demo");
				await launch();
				await click("Signed in only");
				await expect(status).toContainText("could not be confirmed");
				await click("New demo");
				await launch();
				await click("Paid fallback possible");
				await expect(status).toContainText("could not be ruled out");
				await click("New demo");
				await launch();
				await click("Unclear subscription");
				await expect(status).toContainText("could not be confirmed");
			}
		}
		await click("New demo");
		await launch();
		await click("Cancel");
		await expect(status).toContainText("cancelled");
		await click("New demo");
		await click("Sign in");
		await click("Simulate pod replacement");
		await expect(status).toContainText("Run or pod changed");
		await click("New demo");
		await click("Sign in");
		await page.clock.fastForward(60_100);
		await expect(status).toContainText("timed out");
		await click("New demo");
		await click("Cancel");
		await expect(status).toContainText("cancelled");
		// A short window can scroll back as the launcher closes. A repeated
		// outcome click must not activate a different simulation control.
		await page.setViewportSize({ width: 1440, height: 480 });
		await click("New demo");
		await launch();
		await page.evaluate(() => window.scrollTo(0, 110));
		expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
		const warning = page.getByText("Offline simulation");
		const disclaimer = page.getByText(/Synthetic data only/);
		await expect(warning).toBeInViewport({ ratio: 1 });
		await expect(disclaimer).toBeInViewport({ ratio: 1 });
		await page.getByRole("button", { name: "Included subscription", exact: true }).dblclick();
		await expect(status).toContainText("Simulated readiness confirmed");
		await expect(warning).toBeInViewport({ ratio: 1 });
		await expect(disclaimer).toBeInViewport({ ratio: 1 });
		await click("Simulate pod replacement");
		await expect(status).toContainText("Run or pod changed");
		await expect(warning).toBeInViewport({ ratio: 1 });
		await expect(disclaimer).toBeInViewport({ ratio: 1 });
		await click("New demo");
		await launch();
		await click("Simulate worker loss");
		await expect(status).toContainText("Worker lost");
		await expect(status).toContainText("Worker released");
		// Put a refusal over the exact position New demo would occupy if
		// collapsing the panel reset the scroll position after the first click.
		await page.setViewportSize({ width: 1440, height: 360 });
		await page.evaluate(() => window.scrollTo(0, 0));
		const restart = page.getByRole("button", { name: "New demo" });
		const restartBox = await restart.boundingBox();
		if (!restartBox) throw new Error("Missing restart control");
		await restart.click();
		await launch();
		const refusal = page.getByRole("button", { name: "Signed in only" });
		const y = restartBox.y + restartBox.height / 2;
		await refusal.evaluate((element, center) => {
			const rect = element.getBoundingClientRect();
			window.scrollBy(0, rect.y + rect.height / 2 - center);
		}, y);
		const x = restartBox.x + restartBox.width / 2;
		expect(
			await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.textContent, { x, y }),
		).toBe("Signed in only");
		await page.mouse.dblclick(x, y);
		await expect(status).toContainText("could not be confirmed");
		await expect(refusal).toBeDisabled();
		expect(unexpected).toEqual([]);
	} finally {
		await server.close();
	}
});
