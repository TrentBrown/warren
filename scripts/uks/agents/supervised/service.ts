// One private service, under operator process supervision. Read the token only in memory.
import { bootServer } from "../../../../src/server/main/index.ts";

const dir = process.argv[2];
if (!dir?.startsWith("/") || process.argv.length !== 3) process.exit(2);
process.umask(0o077);
try {
	const token = await Bun.file(`${dir}/key`).text();
	const profile = await Bun.file(`${dir}/profile`).json();
	if (!/^[0-9a-f]{64}$/.test(token) || profile?.socket !== `${dir}/control`) process.exit(2);
	const server = await bootServer({
		env: {
			WARREN_API_TOKEN: token,
			WARREN_CODEX_ASSIGNMENT: JSON.stringify(profile),
			WARREN_DATA_DIR: `${dir}/data`,
			WARREN_BIND_SOCKET: `${dir}/http`,
			WARREN_UI_DIST_DIR: `${import.meta.dir}/../../../../src/ui/dist`,
			WARREN_SCHEDULER_DISABLED: "1",
			WARREN_PREVIEW_EVICTION_DISABLED: "1",
		},
	});
	const stop = () => void server.stop().then(() => process.exit(0));
	process.once("SIGTERM", stop);
	process.once("SIGINT", stop);
} catch {
	console.error("Private Warren unavailable");
	process.exit(1);
}
