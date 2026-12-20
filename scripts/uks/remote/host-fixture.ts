import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type RelayLink, relayConfig, scope } from "../../../src/runtime/remote/profile.ts";
import { testConfig, tlsFixture } from "../../synthetic-worker/test/external.ts";

export function hostFixture() {
	const root = mkdtempSync(join(tmpdir(), "relay-"));
	const profilePath = join(root, "profile");
	const direct = testConfig();
	const api = tlsFixture(root);
	direct.contract.callbackCa = tlsFixture(root, direct.contract.callbackIp).cert;
	const callback = leaf(root, direct.contract.callbackIp);
	Object.assign(direct, callback, { apiCa: api.cert, apiPort: 16443 });
	const link: RelayLink = {
		contract: direct.contract,
		apiIp: direct.apiIp,
		apiPort: 16443,
		apiCa: api.cert,
		peer: "100.64.0.2",
		podIp: "10.0.0.9",
		backend: crypto.randomUUID(),
		hostPin: "b".repeat(64),
		policy: "c".repeat(64),
		session: crypto.randomUUID(),
		node: 7,
		access: "fixture",
		expiresAt: Date.now() + 3600000,
		cloud: false,
	};
	const profile = {
		mode: "relay",
		link,
		signingKey: direct.signingKey,
		apiKey: "d".repeat(64),
		callbackKey: "e".repeat(64),
		admit: true,
	};
	const config = relayConfig(profile, profilePath);
	const record = `${profilePath}.evidence`;
	function issue(checks: unknown, target = link) {
		writeFileSync(record, JSON.stringify({ scope: scope(target), checks }), { mode: 0o600 });
	}
	function good(at = Date.now()) {
		const pass = { at, result: "healthy" };
		return { relay: pass, api: pass, preflight: pass, host: pass, overlay: pass, cluster: pass };
	}
	return {
		root,
		direct,
		profile,
		config,
		record,
		issue,
		good,
		link,
		profilePath,
		callback,
		[Symbol.dispose]() {
			rmSync(root, { recursive: true, force: true });
		},
	};
}

function leaf(root: string, ip: string) {
	writeFileSync(
		join(root, "extensions"),
		`basicConstraints=critical,CA:FALSE\nsubjectAltName=IP:${ip}\n`,
	);
	function openssl(args: string[]) {
		const proc = Bun.spawnSync(["openssl", ...args], {
			cwd: root,
			env: { PATH: process.env.PATH },
		});
		if (proc.exitCode !== 0) throw new Error("Failed to issue disposable leaf");
	}
	openssl([
		"req",
		"-new",
		"-newkey",
		"ec",
		"-pkeyopt",
		"ec_paramgen_curve:prime256v1",
		"-nodes",
		"-subj",
		"/CN=callback",
		"-keyout",
		"leaf.key",
		"-out",
		"leaf.csr",
	]);
	openssl([
		"x509",
		"-req",
		"-in",
		"leaf.csr",
		"-CA",
		"cert.pem",
		"-CAkey",
		"key.pem",
		"-CAcreateserial",
		"-days",
		"1",
		"-extfile",
		"extensions",
		"-out",
		"leaf.crt",
	]);
	return {
		key: readFileSync(join(root, "leaf.key"), "utf8"),
		cert: readFileSync(join(root, "leaf.crt"), "utf8"),
	};
}

export async function doctor(
	root: string,
	url: string,
	token: string,
	mode: "json" | "ndjson" | "pretty" | "default" = "json",
) {
	const proc = Bun.spawn(
		[
			"bun",
			join(import.meta.dir, "../../../src/cli/main.ts"),
			"doctor",
			"relay",
			...(mode === "json" ? ["--json"] : mode === "default" ? [] : ["--output", mode]),
		],
		{
			cwd: root,
			env: {
				PATH: process.env.PATH,
				HOME: root,
				WARREN_CLIENT_CONFIG: join(root, "private-client.json"),
				WARREN_BASE_URL: url,
				WARREN_API_TOKEN: token,
			},
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const [code, out, err] = await Promise.all([
		proc.exited,
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
	]);
	return { code, out, err };
}
