import type { Command } from "commander";
import { instanceRelay, type RelayReport } from "../../core/wire.ts";
import { parseRelayJson } from "../../core/wire-runtime.ts";
import { type ClientConfigSource, resolveClientConfigWithSources } from "../client.ts";
import { errorRecord } from "../json-contract.ts";
import { type CliContext, isJsonMode, usageFailure, writeRecord, writeResult } from "../output.ts";

function when(value: number | null) {
	return value === null ? "none" : new Date(value).toISOString();
}
function formatRelay(report: RelayReport) {
	const { dispatch } = report;
	return [
		`External workers · ${report.mode} · ${when(report.asOf)}`,
		`Dispatch ${dispatch.allowed ? "allowed" : "locked"} — ${dispatch.reason} ${dispatch.action}`,
		...report.paths.map((p) =>
			[
				`${p.name} · ${p.state} · ${p.check} · ${p.scope}`,
				`  Checked ${when(p.checkedAt)} · Last success ${when(p.lastSuccess)} · Fresh until ${when(p.freshUntil)}`,
				`  ${p.reason} ${p.action}`,
			].join("\n"),
		),
	].join("\n");
}

// The generic CLI hint includes the local config path. Keep relay exports path-free.
function credentialHint(source?: ClientConfigSource) {
	if (source === "env")
		return "Warren rejected the token from WARREN_API_TOKEN in the environment. Check it or unset it to use the saved login.";
	if (source === "config-file")
		return "Warren rejected the token from the client config file. Run warren login to replace it.";
	return "No operator token is configured. Run warren login.";
}

function unavailable(context: CliContext, code: number, source?: ClientConfigSource) {
	const message =
		code === 4
			? `${credentialHint(source)} Dispatch permission unknown.`
			: "Worker status unavailable. Dispatch permission unknown.";
	context.stdio.stderr.write(`${message}\n`);
	if (isJsonMode(context))
		writeRecord(context, errorRecord("doctor relay", code, { code: "relay_unavailable", message }));
	return code;
}

async function doctorRelay(context: CliContext) {
	try {
		const {
			config: { baseUrl, token },
			tokenSource,
		} = resolveClientConfigWithSources(context.env);
		if (!token) return unavailable(context, 4);
		const url = new URL(baseUrl);
		if (
			url.username ||
			url.password ||
			url.search ||
			url.hash ||
			!(
				url.protocol === "https:" ||
				(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
			)
		)
			return unavailable(context, 3);
		url.pathname = `${url.pathname.replace(/\/$/, "")}/instance`;
		const response = await fetch(url, {
			headers: { authorization: `Bearer ${token}` },
			redirect: "error",
			cache: "no-store",
			signal: AbortSignal.timeout(5000),
		});
		if (response.status === 401 || response.status === 403)
			return unavailable(context, 4, tokenSource);
		if (!response.ok) return unavailable(context, 3);
		const report = instanceRelay(await instance(response), Date.now());
		if (!report) return unavailable(context, 1);
		writeResult(context, report, formatRelay(report));
		return report.dispatch.allowed ? 0 : 1;
	} catch {
		return unavailable(context, 3);
	}
}

export function registerRelayDoctor(parent: Command, context: CliContext) {
	parent
		.command("relay")
		.description("read recorded external worker health and dispatch permission from Warren")
		.action(async () => {
			if (parent.options.some((o) => parent.getOptionValueSource(o.attributeName()) === "cli")) {
				process.exitCode = usageFailure(
					context,
					"doctor relay uses the configured Warren connection only",
				);
				return;
			}
			process.exitCode = await doctorRelay(context);
		});
}

async function instance(response: Response) {
	const reader = response.body?.getReader();
	if (!reader) return;
	let size = 0;
	const bytes: Uint8Array[] = [];
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > 65536) throw new Error("Oversize response");
			bytes.push(value);
		}
		try {
			return parseRelayJson(Buffer.concat(bytes).toString()) as {
				runtime?: unknown;
				relay?: unknown;
			} | null;
		} catch {
			return undefined;
		}
	} finally {
		await reader.cancel();
	}
}
