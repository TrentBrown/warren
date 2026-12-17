const limits = {
	cores: 16,
	memory: 53248, // 4096 MiB in use plus three 16 GiB workers
	public_ipv4: 4,
	managed_kubernetes: 2,
	routers: 2,
	networks: 2,
};
const ok = () =>
	new Response(null, { headers: { "docker-content-digest": `sha256:${"1".repeat(64)}` } });
const status = (status: number) => new Response("response-sentinel", { status });
const account = (values: object = limits) =>
	Response.json({ account: { resource_limits: { storage: 500, ...values } } });
const grant = () => Response.json({ token: "private-sentinel" });
const anon = () => Response.json({ token: "anonymous" });
type Step = () => Response;

export function success(): Step[] {
	return [
		() => account(),
		grant,
		ok,
		anon,
		ok,
		grant,
		ok,
		() => status(403),
		grant,
		ok,
		anon,
		() => status(401),
	];
}

export { account, anon, grant, limits, ok, type Step, status };
