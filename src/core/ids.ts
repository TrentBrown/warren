/**
 * Prefixed ID generators (docs/http-api.md).
 *
 * Each ID is a stable two-part string: a domain prefix and a 12-char
 * lowercase base32 suffix (~60 bits of entropy). Prefixes are reserved per
 * kind so a stray ID can be classified at a glance.
 *
 * ```
 * prj_xxxxxxxxxxxx  project
 * run_xxxxxxxxxxxx  run
 * qst_xxxxxxxxxxxx  question
 * crd_xxxxxxxxxxxx  coordinator
 * stc_xxxxxxxxxxxx  steer
 * ```
 *
 * Agents are keyed by their canopy prompt name, not a generated ID. The
 * `sched_` prefix is reserved for V2 (cron + webhook scheduling).
 */

import { isRunId, RUN_ID_FORMAT } from "./wire-runtime.ts";

// Every prefixed ID uses the same suffix as the run ID on the wire.
const { alphabet: BASE32_ALPHABET, suffixLength: SUFFIX_LEN } = RUN_ID_FORMAT;

const PREFIXES = {
	project: "prj",
	run: RUN_ID_FORMAT.prefix,
	planRun: "plnr",
	conversation: "conv",
	message: "msg",
	/** One in-pod finalize attempt (pl-829f step 20 / warren-0d35). Correlates a
	 * `K8sProvider.finalize` request with the in-pod harness's result POST. */
	finalizeAttempt: "fin",
	/** One questions-inbox question (docs/design/questions-inbox.md). */
	question: "qst",
	/** One coordinator identity (docs/design/coordinators.md). */
	coordinator: "crd",
	/** One steer record (docs/design/steering-authority.md). */
	steer: "stc",
} as const;

export type IdKind = keyof typeof PREFIXES;

export function generateId(kind: IdKind): string {
	return `${PREFIXES[kind]}_${randomSuffix()}`;
}

export function isId(kind: IdKind, value: unknown): value is string {
	if (kind === "run") return isRunId(value);
	if (typeof value !== "string") return false;
	const prefix = `${PREFIXES[kind]}_`;
	if (!value.startsWith(prefix)) return false;
	const suffix = value.slice(prefix.length);
	if (suffix.length !== SUFFIX_LEN) return false;
	for (const ch of suffix) {
		if (!BASE32_ALPHABET.includes(ch)) return false;
	}
	return true;
}

function randomSuffix(): string {
	const bytes = new Uint8Array(SUFFIX_LEN);
	crypto.getRandomValues(bytes);
	let out = "";
	for (const byte of bytes) {
		const idx = byte % BASE32_ALPHABET.length;
		out += BASE32_ALPHABET[idx];
	}
	return out;
}
