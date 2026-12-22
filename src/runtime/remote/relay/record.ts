import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { z } from "zod";
import { RELAY_CHECKS, type RelayCheck } from "../../../core/wire.ts";
import { inputJson, type RelayConfig, scope, type WorkerConfig } from "../profile.ts";

const check = z
	.strictObject({
		at: z.int().positive().max(8639999999699999),
		result: z.enum(["healthy", "failed", "identity", "lost"]),
		lastSuccess: z.int().positive().optional(),
	})
	.refine((v) => v.lastSuccess === undefined || (v.lastSuccess < v.at && v.result !== "healthy"));
export const checks = Object.keys(RELAY_CHECKS) as RelayCheck[];
const evidence = z.strictObject({
	scope: z.string().regex(/^[0-9a-f]{64}$/),
	checks: z.partialRecord(z.enum(checks.filter((id) => id !== "callback")), check),
});
export type Observation = z.infer<typeof check>;
export type Evidence = z.infer<typeof evidence>;

type Config = RelayConfig | WorkerConfig;
function protectedRecord(config: Config, suffix: string): unknown {
	const fd = openSync(
		`${config.profilePath}.${suffix}`,
		constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	);
	try {
		const stat = fstatSync(fd);
		if (
			!stat.isFile() ||
			stat.size > 16384 ||
			(stat.mode & 0o022) !== 0 ||
			(stat.uid !== 0 && stat.uid !== process.getuid?.())
		)
			return;
		return inputJson(readFileSync(fd, "utf8"));
	} finally {
		closeSync(fd);
	}
}

export function load(config: Config): Evidence | undefined {
	const record = evidence.parse(protectedRecord(config, "evidence"));
	return record.scope === scope(config.link) ? record : undefined;
}
const grant = z.strictObject({
	scope: z.string(),
	runId: z.string(),
	issuedAt: z.int().positive(),
	until: z.int().positive(),
});
export function grantFor(config: WorkerConfig) {
	try {
		const g = grant.parse(protectedRecord(config, "grant"));
		if (g.scope === scope(config.link) && g.runId === config.contract.runId) return g;
	} catch {
		/* An absent or invalid grant never prevents reconciliation. */
	}
	return undefined;
}
