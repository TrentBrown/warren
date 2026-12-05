/**
 * Record the model a run actually ran (warren#7).
 *
 * `runs.model` is the DECLARED model, frozen at dispatch. The claude CLI names
 * the model it really used in its stream-json `system`/`init` envelope
 * (`{"type":"system","subtype":"init","model":"claude-…",…}`). Before the
 * adapter passed `--model`, the two disagreed on every run: Playpen recorded
 * `claude-sonnet-4-6` while the CLI ran its own default. The bridge hands each
 * persisted event here; an init envelope whose model differs from the row
 * overwrites `runs.model`, so the run record and per-model cost analytics
 * name the real model.
 *
 * Cost needs no change: claude-code cost is the CLI's own `total_cost_usd`
 * (see `extractClaudeUsage`), priced by the CLI against the model it ran.
 *
 * Best-effort: a failed read or write is logged at warn and never stops the
 * bridge.
 */

import type { Repos } from "../../db/repos/index.ts";
import type { BridgeLogger } from "./types.ts";

/** The model an init envelope reports, or `null` for any other payload. */
export function initEnvelopeModel(payload: unknown): string | null {
	if (payload === null || typeof payload !== "object") return null;
	const env = payload as { type?: unknown; subtype?: unknown; model?: unknown };
	if (env.type !== "system" || env.subtype !== "init") return null;
	if (typeof env.model !== "string") return null;
	const model = env.model.trim();
	return model === "" ? null : model;
}

export async function recordObservedModel(
	repos: Pick<Repos, "runs">,
	runId: string,
	payload: unknown,
	logger?: BridgeLogger,
): Promise<void> {
	const observed = initEnvelopeModel(payload);
	if (observed === null) return;
	try {
		const run = await repos.runs.get(runId);
		if (run === null || run.model === observed) return;
		await repos.runs.setModel(runId, observed);
		logger?.info?.(
			{ runId, declaredModel: run.model, observedModel: observed },
			"run model differs from the declared model; recorded the model the harness ran",
		);
	} catch (err) {
		logger?.warn?.(
			{ runId, observedModel: observed, err: err instanceof Error ? err.message : String(err) },
			"could not record the observed run model; the run keeps its declared model",
		);
	}
}
