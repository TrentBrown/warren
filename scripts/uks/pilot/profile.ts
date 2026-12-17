import { isIPv4 } from "node:net";
import { resolve } from "node:path";
import { z } from "zod";

function operator(value: string) {
	const ip = value.slice(0, -3);
	if (!value.endsWith("/32") || !isIPv4(ip)) return false;
	const [a = 0, b = 0, c = 0] = ip.split(".").map(Number);
	if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
	if (a === 100 && b >= 64 && b <= 127) return false;
	if ((a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)) return false;
	return !reserved(a, b, c);
}

function reserved(a: number, b: number, c: number) {
	if (a === 192 && b === 88 && c === 99) return true;
	if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) return true;
	if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
	return a === 203 && b === 0 && c === 113;
}

function privateSubnet(value: string) {
	const ip = value.slice(0, -3);
	return (
		value.endsWith(".0/24") && isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
	);
}

const identity = z
	.string()
	.min(1)
	.max(39)
	.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const label = z
	.string()
	.min(1)
	.refine((s) => s.trim() === s && !/\p{Cc}/u.test(s));
const count = z.int().nonnegative();
export const usage = z.strictObject({
	cores: count,
	memory: count,
	public_ipv4: count,
	managed_kubernetes: count,
	routers: count,
	networks: count,
});

// Git accepts single-label domains (including bot@x). Keep identifiers
// literal through Kubernetes environment expansion and Git parsing.
const gitIdentity = label.refine((s) => !/[<>]/.test(s) && !s.includes("$(") && !s.includes("$$"));

export const profile = z.strictObject({
	name: identity.refine((s) => /^[a-z]/.test(s) && s.length >= 2),
	operator: z.string().refine(operator),
	subnet: z.string().refine(privateSubnet),
	owner: identity,
	registryUser: identity,
	revision: z.string().regex(/^[a-f0-9]{40}$/),
	gitName: gitIdentity,
	gitEmail: gitIdentity.regex(/^[^\s@]+@[^\s@]+$/),
	maxSpendUsdCents: z.int().positive(),
	maxMinutes: z.int().positive(),
	stopOwner: label,
	stateDirectory: label.refine((s) => s !== "/" && resolve(s) === s),
	backupReference: label,
	restoreReference: label,
	inUse: usage,
});
export type Profile = z.infer<typeof profile>;

export const images = ["warren", "warren-agent", "warren-workspace-init"] as const;

export const pilotWorkers = { cores: 4, memoryGiB: 16, min: 2, initial: 2, max: 3 } as const;

export function variables(p: Profile) {
	const { cores, memoryGiB, min, initial, max } = pilotWorkers;
	const plan = `STARTER-${cores}xCPU-${memoryGiB}GB`;
	return {
		name: p.name,
		zone: "us-chi1",
		network_cidr: p.subnet,
		operator_cidrs: [p.operator],
		cluster_plan: "dev-md",
		worker_groups: { workers: { plan, min, initial, max } },
	};
}
