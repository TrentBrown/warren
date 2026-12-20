// The deadline applies through the final byte, including stalled bodies.
// Do not expose arbitrary error text from the status endpoint to the console.
export async function fetchInstance(init: RequestInit) {
	const timeout = AbortSignal.timeout(5000);
	const signal = init.signal ? AbortSignal.any([timeout, init.signal]) : timeout;
	const response = await fetch("/instance", {
		...init,
		signal,
		redirect: "error",
		cache: "no-store",
	});
	if (!response.ok) {
		void response.body?.cancel().catch(() => {});
		return new Response(null, {
			status: response.status,
			statusText: "Instance status unavailable",
		});
	}
	const reader = response.body?.getReader();
	if (!reader) throw new Error("Missing instance status");
	const bytes = new Uint8Array(65536);
	let size = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			if (size + value.length > bytes.length) throw new Error("Oversized instance status");
			bytes.set(value, size);
			size += value.length;
		}
		return new Response(bytes.subarray(0, size));
	} finally {
		void reader.cancel().catch(() => {});
	}
}
