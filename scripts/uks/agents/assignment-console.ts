import { chromium } from "@playwright/test";

// Optional developer smoke test. All requests, including static assets, go
// through the temporary server's Unix socket. Never visit an external page.
export async function checkConsole(unix: string, id: string, token: string, expected: string) {
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage({ serviceWorkers: "block" });
		await page.addInitScript((value) => localStorage.setItem("warren.apiToken", value), token);
		await page.route("**/*", async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			if (
				url.origin !== "http://warren.test" ||
				req.method() !== "GET" ||
				url.pathname.includes("stream")
			)
				return route.abort();
			try {
				const r = await fetch(req.url(), {
					unix,
					headers: req.headers(),
					redirect: "error",
					signal: AbortSignal.timeout(3000),
				});
				await route.fulfill({
					status: r.status,
					contentType: r.headers.get("content-type") ?? "text/plain",
					body: Buffer.from(await r.arrayBuffer()),
				});
			} catch {
				await route.abort().catch(() => {});
			}
		});
		await page.goto("http://warren.test/#/runs", { waitUntil: "domcontentloaded" });
		await page
			.getByText("warren-codex", { exact: false })
			.filter({ visible: true })
			.first()
			.waitFor({ timeout: 5000 });
		await page.goto(`http://warren.test/#/runs/${id}`);
		await page
			.getByLabel("Kubernetes worker")
			.getByText(expected, { exact: false })
			.first()
			.waitFor({ timeout: 5000 });
	} finally {
		await browser.close();
	}
}
