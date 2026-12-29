// With no arguments, test the worker's page. In the local rehearsal only,
// an external sandboxed Chromium can reach that page through a private socket.
const { createServer } = require("node:http");
const net = require("node:net");
const fs = require("node:fs");
const { once } = require("node:events");
const assert = require("node:assert/strict");

async function browse(port) {
	const { chromium } = require("playwright-core");
	const browser = await chromium.launch({
		chromiumSandbox: true,
		executablePath: process.env.CHROME_BIN,
		headless: true,
		timeout: 10000,
	});
	try {
		const page = await browser.newPage({ serviceWorkers: "block" });
		page.setDefaultTimeout(5000);
		const url = `http://127.0.0.1:${port}/`;
		await page.route("**/*", (r) => (r.request().url() === url ? r.continue() : r.abort()));
		await page.goto(url);
		const button = page.locator("button");
		assert.equal(await button.innerText(), "ready");
		await button.click();
		assert.equal(await button.innerText(), "42");
	} finally {
		await browser.close();
	}
}

function tunnel(target) {
	return net.createServer((socket) => {
		const dest = net.connect(target);
		socket.on("error", () => dest.destroy());
		dest.on("error", () => socket.destroy());
		socket.pipe(dest).pipe(socket);
	});
}

async function listen(server, address = { host: "127.0.0.1", port: 0 }) {
	server.listen(address);
	await once(server, "listening");
	return server.address();
}

async function main() {
	if (process.argv[2] === "observer") {
		const addr = await listen(tunnel(process.argv[3]));
		await browse(addr.port);
		return;
	}
	const app = createServer((_req, res) => {
		res.writeHead(200, { "Content-Type": "text/html" });
		res.end(fs.readFileSync("index.html"));
	});
	const addr = await listen(app);
	if (process.env.WARREN_LOCAL_OBSERVER !== "1") return browse(addr.port);
	await listen(tunnel({ host: "127.0.0.1", port: addr.port }), "/observer/page");
	const client = net.connect("/observer/request");
	const [answer] = await Promise.race([once(client, "data"), once(client, "end")]);
	assert.equal(answer.toString(), "PASS");
}

setTimeout(() => process.exit(2), 22000).unref();
main().then(
	() => process.exit(0),
	() => process.exit(1),
);
