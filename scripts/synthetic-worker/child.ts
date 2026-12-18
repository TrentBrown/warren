import { writeFile } from "node:fs/promises";
import { runGitOrThrow } from "../../src/workspace/git/exec.ts";

// This is the entire workload. The parent owns the callback token and finalize.
const [mode, runId] = process.argv.slice(2);
if (!runId || runId !== process.env.WARREN_RUN_ID || process.env.WARREN_API_TOKEN) process.exit(2);
console.log(`synthetic started ${runId}`);
if (mode === "wait") {
	await Bun.sleep(30_000);
	process.exit(124);
}
if (mode !== "success") process.exit(42);
await writeFile("synthetic-receipt.txt", `completed ${runId}\n`, { flag: "wx" });
await runGitOrThrow(["add", "--", "synthetic-receipt.txt"]);
await runGitOrThrow(["commit", "-qm", "Record synthetic run", "--", "synthetic-receipt.txt"]);
console.log(`synthetic committed ${runId}`);
