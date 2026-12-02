import { describe, expect, test } from "bun:test";
import { WarrenClient } from "./index.ts";
import { jsonResponse, stub } from "./test-helpers.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";

function recordingClient(status: number, body: unknown) {
	const seen: { url: string; method: string | undefined; body: string | undefined }[] = [];
	const c = new WarrenClient({
		config: { baseUrl: "https://w.local" },
		fetch: stub(async (input, init) => {
			seen.push({ url: String(input), method: init?.method, body: init?.body as string });
			return jsonResponse(status, body);
		}),
	});
	return { c, seen };
}

describe("WarrenClient governed delivery", () => {
	test("dispatch forwards delivery verbatim", async () => {
		const { c, seen } = recordingClient(201, { run: { id: "r1" }, sandbox: { id: "b1" } });
		await c.dispatch({ agent: "a", project: "p", prompt: "x", delivery: { mode: "governed" } });
		expect(JSON.parse(seen[0]?.body ?? "{}").delivery).toEqual({ mode: "governed" });
	});

	test("authorizeDelivery POSTs the exact body to the run's authorization route", async () => {
		const authorization = { commit: SHA, branch: "t/b", openPr: false, authorizedAt: "x" };
		const { c, seen } = recordingClient(200, {
			run: { id: "r 1" },
			authorization,
			replayed: false,
		});
		const res = await c.authorizeDelivery("r 1", {
			commit: SHA,
			branch: "t/b",
			expectedRemoteSha: null,
		});
		expect(seen[0]?.method).toBe("POST");
		expect(seen[0]?.url).toBe("https://w.local/runs/r%201/delivery-authorization");
		expect(JSON.parse(seen[0]?.body ?? "{}")).toEqual({
			commit: SHA,
			branch: "t/b",
			expectedRemoteSha: null,
		});
		expect(res.authorization).toEqual(authorization);
		expect(res.replayed).toBe(false);
	});

	test("revokeDeliveryAuthorization DELETEs the route", async () => {
		const { c, seen } = recordingClient(200, { run: { id: "r1" }, revoked: true });
		const res = await c.revokeDeliveryAuthorization("r1");
		expect(seen[0]?.method).toBe("DELETE");
		expect(seen[0]?.url).toBe("https://w.local/runs/r1/delivery-authorization");
		expect(res.revoked).toBe(true);
	});

	test("a 409 surfaces as a client error", async () => {
		const { c } = recordingClient(409, {
			error: { code: "state_transition_error", message: "agent has ended" },
		});
		await expect(c.authorizeDelivery("r1", { commit: SHA, branch: "b" })).rejects.toThrow(
			"agent has ended",
		);
	});
});
