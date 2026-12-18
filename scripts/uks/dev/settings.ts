import { isIPv4 } from "node:net";
import { check } from "../check.ts";

export const control = "warren-dev";
export const runs = "warren-dev-runs";
export const callback = `http://warren.${control}.svc.cluster.local:8080`;

export interface Settings {
	warren: string;
	init: string;
	synthetic: string;
	postgres: string;
	api: string;
}

// Require dedicated repository names as well as distinct immutable manifests.
// Operators still verify signatures, platform and contents before rollout.
export function settings(input: string): Settings {
	const lines = input.trimEnd().split(/\r?\n/);
	const [warren, init, synthetic, postgres, api] = lines;
	check(
		lines.length === 5 && warren && init && synthetic && postgres && api,
		"Expected four image references and a private API IPv4 address",
	);
	const digests = new Set<string>();
	const images = {
		"warren-dev": warren,
		"warren-workspace-init": init,
		"warren-synthetic": synthetic,
		postgres,
	};
	for (const [role, ref] of Object.entries(images)) {
		const match =
			/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\/(?:[a-z0-9]+(?:[-._][a-z0-9]+)*\/)*([a-z0-9-]+)@sha256:([a-f0-9]{64})$/.exec(
				ref,
			);
		check(
			ref.length <= 255 && match?.[1] === role && match[2],
			`Invalid digest reference for ${role}`,
		);
		digests.add(match[2]);
	}
	check(digests.size === 4, "Expected distinct image digests");
	check(
		isIPv4(api) && /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(api),
		"Expected private API address",
	);
	return { warren, init, synthetic, postgres, api };
}
