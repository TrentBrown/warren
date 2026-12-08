/**
 * Coordinator attention config (warren#27, docs/design/coordinators.md,
 * "Attention and waiting"): `attention: { stallAfterMinutes }` in
 * `.warren/config.yaml`.
 *
 * A coordinator's worker list marks an unfinished worker `stalled` once it
 * has recorded no run event for `stallAfterMinutes` minutes. Absent → the
 * default `DEFAULT_STALL_AFTER_MINUTES` (20). A warning only: the heartbeat
 * watchdog still owns failing a silent run.
 */

import { z } from "zod";

const RANGE = "attention.stallAfterMinutes must be an integer from 1 to 1440";

export const AttentionConfigSchema = z
	.object({
		stallAfterMinutes: z.number().int(RANGE).min(1, RANGE).max(1440, RANGE).optional(),
	})
	.strict();

export type AttentionConfig = z.infer<typeof AttentionConfigSchema>;
