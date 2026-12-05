/**
 * Runtime-assembled secret samples for the questions-inbox tests
 * (docs/design/questions-inbox.md, W4). Assembled from fragments so no
 * realistic credential literal sits in the source (GitHub push protection
 * scans it). One sample per screened class, keyed by class name.
 */

const join = (...parts: string[]): string => parts.join("");

export const SECRET_SAMPLES: Readonly<Record<string, string>> = {
	"private-key": join("-----BEGIN ", "RSA PRIVATE", " KEY-----\nMIIE..."),
	"aws-access-key": join("AK", "IA", "QWERTYUIOPASDFGH"),
	"github-token": join("gh", "p_", "a1B2".repeat(9)),
	"slack-token": join("xo", "xb-", "1234567890-abcdef"),
	"provider-api-key": join("s", "k-", "proj", "A".repeat(24)),
	"assigned-secret": join("pass", "word: ", '"', "hunter2hunter2", '"'),
	"bearer-credential": join("Bea", "rer ", "abc.def-ghi_jkl"),
};

/** A sample by class; throws on an unknown class so a typo fails loudly. */
export function secretSample(name: string): string {
	const sample = SECRET_SAMPLES[name];
	if (sample === undefined) throw new Error(`no secret sample for ${name}`);
	return sample;
}
