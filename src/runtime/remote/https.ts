import { isUtf8 } from "node:buffer";
import { request } from "node:https";
import { isIPv4 } from "node:net";

export function privateIp(value: string) {
	return isIPv4(value) && /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(value);
}

// No ambient kubeconfig, proxy, redirects, shared connection pool or default CAs.
// The caller owns the endpoint, role and path. Never attach response text to errors.
export function secureRequest(
	url: string,
	ca: string,
	token: string,
	method: string,
	body?: unknown,
	timeoutMs = 5000,
) {
	const data = body === undefined ? undefined : JSON.stringify(body);
	return new Promise<{ status: number; text: string; validUtf8: boolean }>((resolve, reject) => {
		const req = request(
			url,
			{
				method,
				agent: false,
				ca,
				rejectUnauthorized: true,
				signal: AbortSignal.timeout(timeoutMs),
				headers: {
					authorization: `Bearer ${token}`,
					"content-type": "application/json",
					...(data ? { "content-length": Buffer.byteLength(data) } : {}),
				},
			},
			(res) => {
				const chunks: Buffer[] = [];
				let size = 0;
				res.on("error", reject);
				res.on("data", (chunk: Buffer) => {
					size += chunk.length;
					if (size > 256 * 1024) {
						res.destroy(new Error("response too large"));
						return;
					}
					chunks.push(chunk);
				});
				res.on("end", () => {
					const bytes = Buffer.concat(chunks);
					resolve({
						status: res.statusCode ?? 0,
						validUtf8: isUtf8(bytes),
						text: bytes.toString(),
					});
				});
			},
		);
		req.on("error", reject);
		req.end(data);
	});
}
