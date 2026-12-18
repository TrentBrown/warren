import { expect, test } from "bun:test";
import { copyFile, mkdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { mkdtempOutsideRepo } from "../../src/workspace/git/test-fixture.ts";

// Exercise the recipe's file layout and command without a daemon or registry.
// The docker-build job separately builds and runs the actual image.
test("starts the packaged command and fails closed without a run", async () => {
	const root = mkdtempOutsideRepo("synthetic-image-");
	try {
		const recipe = await Bun.file(join(import.meta.dir, "Dockerfile")).text();
		const app = join(root, "app");
		const source = join(import.meta.dir, "../..");
		const worker = join(app, "scripts/synthetic-worker");
		expect(recipe).toContain("COPY src ./src");
		expect(recipe).toContain("WORKDIR /app/scripts/synthetic-worker");
		expect(recipe).toContain(
			"COPY scripts/synthetic-worker/worker.ts scripts/synthetic-worker/child.ts ./",
		);
		expect(recipe).toContain("COPY scripts/synthetic-worker/agent-package ./package.json");
		expect(recipe).toContain("USER 1000:1000");
		expect(recipe).toContain("safe.directory /fixtures/warren.git");
		expect(recipe).toContain('CMD ["bun", "run", "agent:run"]');
		await mkdir(worker, { recursive: true });
		await symlink(join(source, "src"), join(app, "src"));
		await copyFile(join(import.meta.dir, "agent-package"), join(worker, "package.json"));
		for (const file of ["worker.ts", "child.ts"])
			await copyFile(join(import.meta.dir, file), join(worker, file));
		const proc = Bun.spawn(["bun", "run", "agent:run"], {
			cwd: worker,
			env: { PATH: process.env.PATH, HOME: root },
			stdout: "pipe",
			stderr: "pipe",
			timeout: 5000,
		});
		expect(await proc.exited).toBe(1);
		expect(await new Response(proc.stderr).text()).toContain("missing required env WARREN_RUN_ID");
		expect(await new Response(proc.stdout).text()).toBe("");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
