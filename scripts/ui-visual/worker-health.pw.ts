import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import {
	DISPATCH_REASONS,
	RELAY_CHECKS,
	RELAY_REASONS,
	type RelayCheck,
	type RelayReport,
	type RelayState,
} from "../../src/core/wire.ts";
import { harnessCases, openCase } from "./harness.ts";

const { fixture, cases } = harnessCases();
const now = fixture.frozenNowMs;
function explanation(id: RelayCheck, state: RelayState) {
	if (state !== "failed") return RELAY_REASONS[state];
	return id === "relay" ? RELAY_REASONS.lost : RELAY_REASONS.identity;
}
function sample(
	mode: RelayReport["mode"],
	decision: keyof typeof DISPATCH_REASONS,
	states: Partial<Record<RelayCheck, RelayState>>,
): RelayReport {
	const [reason, action] = DISPATCH_REASONS[decision];
	const initial = mode === "disabled" ? "disabled" : "unverified";
	return {
		mode,
		asOf: now,
		dispatch: {
			reason,
			action,
			allowed: decision === "allowed",
			validUntil: decision === "allowed" ? now + 90000 : null,
		},
		paths: (Object.keys(RELAY_CHECKS) as RelayCheck[]).map((id) => {
			const [name, check, action] = RELAY_CHECKS[id];
			const state = states[id] ?? initial;
			const checkedAt =
				state === "stale"
					? now - 400000
					: ["failed", "healthy"].includes(state)
						? now - 10000
						: null;
			return {
				id,
				name,
				check,
				scope: id === "fixture" ? "Node 7" : id === "cloud" ? "Account" : "Relay profile",
				state,
				reason: explanation(id, state),
				action,
				checkedAt,
				lastSuccess: state === "failed" ? now - 20000 : checkedAt,
				freshUntil: checkedAt ? checkedAt + 300000 : null,
			};
		}),
	};
}

const connected = { cloud: "unconfigured", api: "healthy", relay: "healthy" } as const;
const qualified = {
	...connected,
	host: "healthy",
	cluster: "healthy",
	overlay: "healthy",
	preflight: "healthy",
} as const;
const scenarios = [
	sample("disabled", "disabled", {}),
	sample("relay", "evidence", { ...connected, api: "unconfigured", relay: "unconfigured" }),
	sample("relay", "locked", { ...qualified, cloud: "healthy" }),
	sample("relay", "read", qualified),
	sample("relay", "evidence", connected),
	sample("relay", "evidence", { ...qualified, callback: "failed" }),
	sample("relay", "evidence", { ...connected, fixture: "healthy" }),
	sample("relay", "evidence", { ...connected, api: "failed" }),
	sample("relay", "evidence", { ...qualified, host: "stale" }),
	sample("relay", "pending", { ...connected, relay: "failed", api: "stale" }),
	sample("relay", "pending", { ...qualified, callback: "healthy" }),
	sample("relay", "allowed", qualified),
];

for (const c of cases.filter((x) => x.page.id === "instance")) {
	test.describe(c.name, () => {
		test.use({ viewport: c.size, colorScheme: c.theme });
		test("worker health agrees with read-only doctor and retires permission on failure", async ({
			page,
		}) => {
			let relay: RelayReport | undefined = scenarios[0];
			let requests = 0;
			const server = createServer((req, res) => {
				requests++;
				if (
					req.method !== "GET" ||
					req.url !== "/instance" ||
					req.headers.authorization !== "Bearer fixture-secret"
				)
					res.writeHead(403);
				res.end(JSON.stringify({ relay, private: "private-marker" }));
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
							relay,
							remoteFixture: relay.dispatch.allowed ? "run_0123456789ab" : undefined,
							private: "private-marker",
						},
					});
				});
				await openCase(page, c, fixture);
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
					for (const row of current.paths)
						for (const field of [row.name, row.state, row.reason, row.check, row.action, row.scope])
							expect(visible).toContain(field);
					expect(visible).not.toContain("private-marker");
					await panel.getByText(/Disposable callback · /).click();
					await expect(panel.getByText(/Diagnostic return only/)).toBeVisible();
					expect(
						await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
					).toBe(true);
				}
				await expect(page.getByText("Dispatch allowed")).toBeVisible();
				const dispatch = page.getByRole("button", { name: "Run Kubernetes fixture" });
				await page.evaluate(() => {
					location.hash = "#/dispatch";
				});
				await expect(dispatch).toBeVisible();
				await expect(page.getByText(/Submit once/)).toBeVisible();
				relay = sample("relay", "allowed", { ...qualified, api: "failed" });
				await page.evaluate(() => {
					location.hash = "#/instance";
				});
				await expect(page.getByText(/permission unknown/)).toBeVisible();
				expect((await doctor()).stdout).toContain("permission unknown");
				await page.evaluate(() => {
					location.hash = "#/dispatch";
				});
				await expect(page.getByRole("heading", { name: "Dispatch run" })).toBeVisible();
				await expect(dispatch).toHaveCount(0);
				relay = scenarios.at(-1);
				await page.reload();
				await expect(dispatch).toBeVisible();
				relay = undefined;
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
				expect(requests).toBe(scenarios.length + 2);
			} finally {
				server.close();
			}
		});
	});
}
