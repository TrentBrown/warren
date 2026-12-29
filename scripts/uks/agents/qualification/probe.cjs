// A single-page test. No URL, browser arguments or code are supplied by the worker.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const url = "http://127.0.0.1/";
const expected = Buffer.from("<button onclick='this.textContent=42'>ready</button>\n");

async function pageBytes() {
	const chunks = [];
	let size = 0;
	for await (const chunk of process.stdin) {
		size += chunk.length;
		assert(size <= expected.length);
		chunks.push(chunk);
	}
	const body = Buffer.concat(chunks);
	assert(body.equals(expected));
	return body;
}

async function main() {
	const body = await pageBytes();
	const browser = await chromium.launch({
		chromiumSandbox: true,
		executablePath: process.env.CHROME_BIN,
		headless: true,
		timeout: 6000,
	});
	try {
		const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
		await context.routeWebSocket("**/*", (ws) => ws.close());
		const page = await context.newPage();
		page.setDefaultTimeout(4000);
		let served = false;
		await context.route("**/*", async (route) => {
			const req = route.request();
			if (
				served ||
				req.url() !== url ||
				req.method() !== "GET" ||
				req.resourceType() !== "document" ||
				req.frame() !== page.mainFrame() ||
				req.redirectedFrom() ||
				req.postDataBuffer() !== null
			)
				return route.abort();
			served = true;
			await route.fulfill({
				status: 200,
				body,
				headers: {
					"content-type": "text/html; charset=utf-8",
					"content-security-policy":
						"default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
					"cache-control": "no-store",
				},
			});
		});
		await page.goto(url);
		assert(served && page.url() === url);
		const button = page.locator("button");
		assert.equal(await button.innerText(), "ready");
		await button.click();
		assert.equal(await button.innerText(), "42");
		await context.close();
	} finally {
		await browser.close();
	}
}

main().then(
	() => process.stdout.write("PASS\n"),
	() => {
		process.exitCode = 1;
	},
);
