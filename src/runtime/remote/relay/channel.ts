import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { inputJson, type ServiceLink, scope } from "../profile.ts";

const apiSocket = "/run/warren-api/worker.sock";
const callbackSocket = "/run/warren-callback/worker.sock";

export function channel(
	role: "api" | "callback",
	link: ServiceLink,
	key: string,
	path = role === "api" ? apiSocket : callbackSocket,
) {
	return {
		path,
		key,
		worker: link.access === "worker",
		context: JSON.stringify(["warren/1", role, scope(link), link.contract.runId]),
	};
}
type Channel = ReturnType<typeof channel>;
const nonce = () => randomBytes(32).toString("hex");
const refused = () => new Error("Relay channel unavailable");

// One challenge and one operation per connection. Authenticate the listener
// before sending a request. Each direction and both nonces enter the MAC.
function signature(c: Channel, phase: string, session: string, data: string) {
	return createHmac("sha256", Buffer.from(c.key, "hex"))
		.update(JSON.stringify([c.context, phase, session, data]))
		.digest("hex");
}
function pack(c: Channel, phase: string, session: string, value: unknown) {
	const data = JSON.stringify(value);
	return `${signature(c, phase, session, data) + data}\n`;
}
function unpack(c: Channel, phase: string, session: string, line: string): unknown {
	const data = line.slice(64);
	const mac = signature(c, phase, session, data);
	if (
		!/^[a-f0-9]{64}/.test(line) ||
		!timingSafeEqual(Buffer.from(line.slice(0, 64)), Buffer.from(mac))
	)
		throw refused();
	return inputJson(data);
}
function challenge(value: unknown) {
	if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) throw refused();
	return value;
}

function records(socket: Socket, timeout = 20000) {
	const timer = setTimeout(() => socket.destroy(), timeout);
	socket.once("close", () => clearTimeout(timer));
	socket.on("error", () => socket.destroy());
	const iter = socket[Symbol.asyncIterator]();
	return async (limit: number) => {
		const parts: Buffer[] = [];
		let size = 0;
		while (true) {
			const { value, done } = await iter.next();
			if (done || !Buffer.isBuffer(value)) throw refused();
			size += value.length;
			if (size > limit) throw refused();
			parts.push(value);
			const end = value.indexOf(10);
			if (end === -1) continue;
			if (end !== value.length - 1) throw refused();
			return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts).subarray(0, -1));
		}
	};
}

export async function exchange(c: Channel, request: unknown, timeout = 20000): Promise<unknown> {
	const socket = connect(c.path);
	const read = records(socket, timeout);
	try {
		const client = nonce();
		socket.write(`${client}\n`);
		const server = challenge(unpack(c, "challenge", client, await read(160)));
		const session = client + server;
		const body = typeof request === "function" ? request() : request;
		socket.write(pack(c, "request", session, body));
		return unpack(c, "response", session, await read(c.worker ? 65536 : 1024));
	} catch {
		throw refused();
	} finally {
		socket.destroy();
	}
}

async function serveOne(socket: Socket, c: Channel, handle: (body: unknown) => Promise<unknown>) {
	const read = records(socket);
	const client = challenge(await read(65));
	const server = nonce();
	socket.write(pack(c, "challenge", client, server));
	const session = client + server;
	const request = unpack(c, "request", session, await read(c.worker ? 65536 : 1024));
	const response = await handle(request);
	socket.end(pack(c, "response", session, response));
}

export async function listen(c: Channel, handle: (body: unknown) => Promise<unknown>) {
	const sockets = new Set<Socket>();
	const server = createServer((socket) => {
		sockets.add(socket);
		socket.once("close", () => sockets.delete(socket));
		void serveOne(socket, c, handle).catch(() => socket.destroy());
	});
	server.maxConnections = 32;
	await new Promise<void>((resolve, reject) => {
		server.on("error", () => reject(refused()));
		server.listen(c.path, () => {
			try {
				chmodSync(c.path, 0o660);
				resolve();
			} catch {
				server.close();
				reject(refused());
			}
		});
	});
	return {
		stop: () =>
			new Promise<void>((resolve) => {
				server.close(() => resolve());
				for (const socket of sockets) socket.destroy();
			}),
	};
}
