// This entry point belongs only in the isolated qualification worker.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const { once } = require("node:events");
const { chromium } = require("playwright-core");

const expected = Buffer.from("<button onclick='this.textContent=42'>ready</button>\n");

async function exercise(url, context) {
	const page = await context.newPage();
	page.setDefaultTimeout(4000);
	let requests = 0;
	let rejected = false;
	await context.routeWebSocket("**/*", (ws) => {
		rejected = true;
		return ws.close();
	});
	await context.route("**/*", (route) => {
		const req = route.request();
		if (
			++requests !== 1 ||
			req.url() !== url ||
			req.method() !== "GET" ||
			req.resourceType() !== "document" ||
			req.frame() !== page.mainFrame() ||
			req.redirectedFrom() ||
			req.postDataBuffer() !== null
		) {
			rejected = true;
			return route.abort();
		}
		return route.continue();
	});
	const response = await page.goto(url);
	assert(response && response.status() === 200 && page.url() === url);
	assert((await response.body()).equals(expected));
	const button = page.locator("button");
	assert.equal(await button.innerText(), "ready");
	await button.click();
	assert.equal(await button.innerText(), "42");
	await context.close();
	assert(requests === 1 && !rejected);
}

async function main() {
	const body = fs.readFileSync("/work/A/index.html");
	assert(body.equals(expected));
	let hits = 0;
	const server = http.createServer((req, res) => {
		if (++hits !== 1 || req.method !== "GET" || req.url !== "/") {
			res.writeHead(403).end();
			return;
		}
		res
			.writeHead(200, {
				"content-type": "text/html; charset=utf-8",
				"content-security-policy":
					"default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
				"cache-control": "no-store",
			})
			.end(body);
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	try {
		const browser = await chromium.launch({
			chromiumSandbox: false,
			executablePath: process.env.CHROME_BIN,
			headless: true,
			timeout: 8000,
		});
		try {
			const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
			await exercise(`http://127.0.0.1:${server.address().port}/`, context);
		} finally {
			await browser.close();
		}
		assert.equal(hits, 1);
	} finally {
		server.close();
		server.closeAllConnections();
	}
}

main().then(
	() => process.stdout.write("PASS\n"),
	() => {
		process.exitCode = 1;
	},
);
