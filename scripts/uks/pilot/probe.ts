import { z } from "zod";
import { check } from "../check.ts";
import { images, type Profile, pilotWorkers, usage } from "./profile.ts";

type Transport = (url: string, init: RequestInit) => Promise<Response>;
type Access = { upcloud: string; registry: string };
const increment = {
	cores: pilotWorkers.cores * pilotWorkers.max,
	memory: pilotWorkers.memoryGiB * 1024 * pilotWorkers.max,
	public_ipv4: pilotWorkers.max,
	managed_kubernetes: 1,
	routers: 1,
	networks: 1,
};
const account = z.object({ account: z.object({ resource_limits: usage.loose() }) });
const token = z.object({ token: z.string().regex(/^[a-zA-Z0-9._~+/=-]+$/) });
const accept = [
	"application/vnd.oci.image.index.v1+json",
	"application/vnd.oci.image.manifest.v1+json",
	"application/vnd.docker.distribution.manifest.list.v2+json",
	"application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

async function request(
	send: Transport,
	url: string,
	headers: Record<string, string>,
	method: "GET" | "HEAD" = "GET",
) {
	const response = await send(url, {
		method,
		headers,
		redirect: "error",
		signal: AbortSignal.timeout(10000),
		credentials: "omit",
	});
	check(!response.redirected, "redirect");
	return response;
}

async function quotas(send: Transport, p: Profile, key: string) {
	const res = await request(send, "https://api.upcloud.com/1.3/account", {
		Authorization: `Bearer ${key}`,
	});
	check(res.status === 200, "account");
	const limits = account.parse(await res.json()).account.resource_limits;
	for (const key of Object.keys(increment) as (keyof typeof increment)[]) {
		check(limits[key] - p.inUse[key] >= increment[key], "headroom");
	}
}

// Only GHCR receives registry credentials. Build both endpoints locally,
// never follow a challenge URL, and never trust the body of an error.
async function manifest(send: Transport, p: Profile, image: string, password?: string) {
	const repo = `${p.owner}/${image}`;
	const params = new URLSearchParams({ service: "ghcr.io", scope: `repository:${repo}:pull` });
	const headers: Record<string, string> = {};
	if (password !== undefined) {
		headers.Authorization = `Basic ${Buffer.from(`${p.registryUser}:${password}`).toString("base64")}`;
	}
	const grant = await request(send, `https://ghcr.io/token?${params}`, headers);
	if (grant.status === 401 || grant.status === 403) return null;
	check(grant.status === 200, "registry token");
	const bearer = token.parse(await grant.json()).token;
	const reply = await request(
		send,
		`https://ghcr.io/v2/${repo}/manifests/${p.revision}`,
		{
			Authorization: `Bearer ${bearer}`,
			Accept: accept,
		},
		"HEAD",
	);
	if (reply.status === 401 || reply.status === 403) return null;
	const digest = reply.headers.get("docker-content-digest");
	check(reply.status === 200 && digest && /^sha256:[a-f0-9]{64}$/.test(digest), "manifest");
	return digest;
}

export async function probe(p: Profile, access: Access, send: Transport) {
	let stage = "UpCloud account and quota headroom";
	try {
		await quotas(send, p, access.upcloud);
		let server = "restricted";
		for (const image of images) {
			stage = `authenticated manifest for ${image}`;
			const digest = await manifest(send, p, image, access.registry);
			check(digest, "authenticated manifest");
			stage = `anonymous access for ${image}`;
			const publicDigest = await manifest(send, p, image);
			if (publicDigest === null) continue;
			check(image === "warren" && publicDigest === digest, "unexpected anonymous read");
			server = "public";
		}
		return { ok: true, server } as const;
	} catch {
		return { ok: false, stage } as const;
	}
}
