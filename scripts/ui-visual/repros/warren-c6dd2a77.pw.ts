import { expect, test } from "@playwright/test";
import { harnessCases, openCase } from "../harness.ts";

// warren-c6dd2a77: an open detail tab must retain the first phase after a reconnect.
const { fixture, cases } = harnessCases();
for (const c of cases.filter(
	(c) => c.page.id === "run-detail" && c.theme === "light" && c.viewport === "desktop",
)) {
	test.use({ viewport: c.size, colorScheme: c.theme });
	test("show Running exactly once across worker reconnect and terminal replay", async ({
		page,
	}) => {
		const runId = fixture.ids.runs.running;
		let finished = false;
		let replayed = false;
		const events = [
			{ seq: 1, kind: "worker.phase", payload: { phase: "Pending" } },
			{ seq: 2, kind: "worker.phase", payload: { phase: "Running" } },
			{ seq: 3, kind: "worker.resources", payload: { usage: { memory: "43Mi" } } },
		].map((event) => ({
			...event,
			id: event.seq,
			runId,
			ts: new Date(fixture.frozenNowMs).toISOString(),
			stream: "system",
		}));
		await page.route(`**/runs/${runId}`, async (route) => {
			if (route.request().isNavigationRequest()) return route.continue();
			const response = await route.fetch();
			const { run } = await response.json();
			await route.fulfill({
				response,
				json: {
					run: {
						...run,
						remoteFixture: true,
						runtimeBackend: "k8s",
						state: finished ? "succeeded" : "running",
					},
				},
			});
		});
		await page.route(`**/runs/${runId}/events*`, async (route) => {
			const params = new URL(route.request().url()).searchParams;
			const since = params.get("since");
			// The first stream closes after Pending. Warren persists the next two
			// events during the gap and replays only sequences strictly after since.
			const follow = params.has("follow");
			const rows = follow && since === null ? events.slice(0, 1) : events;
			await route.fulfill({
				contentType: "application/x-ndjson",
				body: rows
					.filter((event) => event.seq > Number(since))
					.map((event) => `${JSON.stringify(event)}\n`)
					.join(""),
			});
			if (!follow) replayed = true;
		});

		await openCase(page, c, fixture);
		const rows = page.locator("details > summary").filter({ hasText: /worker\.(phase|resources)/ });
		await expect(rows.filter({ hasText: "43Mi" })).toBeVisible();
		const expected = [/Pending/, /Running/, /43Mi/];
		await expect(rows).toHaveText(expected);
		finished = true;
		await expect.poll(() => replayed, { timeout: 8000 }).toBe(true);
		await expect(rows).toHaveText(expected);
	});
}
