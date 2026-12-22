import { Database } from "bun:sqlite";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RelayConfig } from "../../../../src/runtime/remote/profile.ts";
import { scope } from "../../../../src/runtime/remote/profile.ts";
import { channel, listen } from "../../../../src/runtime/remote/relay/channel.ts";
import { tlsFixture } from "../../../synthetic-worker/test/external.ts";
import { hostFixture } from "../host-fixture.ts";
import { guardFixture, transport } from "./fixture-custody.ts";
import { callback } from "./fixture-return.ts";
import { arm, Journal } from "./journal.ts";
export function lab(mode = "ok") {
	const f = hostFixture();
	const { root, link } = f;
	const path = (name: string) => join(root, name);
	const save = (name: string, data: unknown) =>
		writeFileSync(path(name), JSON.stringify(data), { mode: 0o600 });
	const read = (name: string) => JSON.parse(readFileSync(path(name), "utf8"));
	const site = {
		root,
		bridge: path("operator"),
		primary: path("warren.db"),
		socket: path("test.sock"),
	};
	chmodSync(root, 0o700);
	const uid = crypto.randomUUID();
	const identity = {
		installation: crypto.randomUUID(),
		volume: crypto.randomUUID(),
		device: "test",
	};
	const pins = { identity, previous: link, nodes: [7, 8] };
	const pod = { uid, node: 8, ip: "10.0.0.29" };
	const observation = {
		identity,
		policy: link.policy,
		hostPin: link.hostPin,
		peer: link.peer,
		deviceValidUntil: link.expiresAt,
		qualified: true,
		owners: [pod],
		endpoints: [{ uid, ip: pod.ip, ready: true }],
		writers: [uid],
		previous: { uid: link.backend, state: "released" },
	};
	save("observation", observation);
	save("mode", mode);
	save("pins", pins);
	save("rollback", true);
	save("site-clock", 0);
	save("verifier", { node: mode === "wrong-node" ? 7 : pod.node, ip: link.contract.callbackIp });
	writeFileSync(
		site.bridge,
		`#!${process.execPath} --no-env-file
import {serveFixture} from ${JSON.stringify(join(import.meta.dir, "fixture-bridge.ts"))}
await serveFixture(process.argv[1])
`,
		{ mode: 0o700 },
	);
	using db = new Database(site.primary);
	db.run("CREATE TABLE runs (state TEXT,worker_id TEXT)");
	db.run("INSERT INTO runs VALUES ('succeeded',NULL)");
	for (const table of ["plan_runs", "run_inbox", "run_steers", "triggers"])
		db.run(`CREATE TABLE ${table}(id TEXT)`);
	arm(root, JSON.stringify(pins));
	// Only this disposable site uses WAL. An uncommitted recovery tick
	// must leave the previous generation and owner readable by the guard.
	using journal = new Database(path("recovery.db"));
	journal.run("PRAGMA journal_mode=WAL");
	using physical = new Database(path("site.db"));
	physical.run("CREATE TABLE site(id INTEGER PRIMARY KEY,value TEXT)");
	physical.run("CREATE TABLE calls(challenge TEXT PRIMARY KEY)");
	save("registration", { generation: entry().generation, approved: pins });
	save("interlock", entry().generation);
	const current = () => {
		const profile: RelayConfig = read("stage").primary;
		transport(root, scope(profile.link), () => true);
		return channel("api", profile.link, profile.apiKey, site.socket);
	};
	async function api() {
		const listener = await listen(
			{
				path: site.socket,
				worker: false,
				get key() {
					return current().key;
				},
				get context() {
					return current().context;
				},
			},
			async (input) => {
				if (JSON.stringify(input) !== '{"op":"read"}') throw new Error();
				return transport(root, scope(read("stage").primary.link), () => ({
					present: mode === "present",
				}));
			},
		);
		const server = callback(
			root,
			mode === "wrong-tls" ? tlsFixture(root, link.contract.callbackIp) : f.callback,
			mode,
		);
		const id = entry().generation;
		const timer = setInterval(() => guardFixture(path("recovery.db"), id), 50);
		return {
			async [Symbol.asyncDispose]() {
				clearInterval(timer);
				await server.stop(true);
				await listener.stop();
			},
		};
	}
	function entry() {
		using j = new Journal(root);
		return j.read();
	}
	const actions = () =>
		existsSync(path("actions")) ? readFileSync(path("actions"), "utf8").trim().split("\n") : [];
	return {
		site,
		pins,
		link,
		pod,
		entry,
		read,
		path,
		actions,
		api,
		save,
		[Symbol.dispose]: f[Symbol.dispose],
	};
}
