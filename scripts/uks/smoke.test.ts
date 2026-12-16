import { expect, test } from "bun:test";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fake = `#!/bin/bash
set -eu
echo "$1 $2" >> "$HOME/actions"
case "$1 $2" in
 "image ls")
   if [[ $CASE == collision && $5 == */warren-agent:* ]] || [[ -f "$HOME/\${5##*/}" ]]; then echo existing; fi ;;
 "build --platform")
   [[ $3 == linux/amd64 && $4 == --load && $5 == -f && $7 == -t ]]
   # Force distinct image content even if the daemon already has an identical untagged build.
   [[ \${9} == --label && \${10} == "io.warren.smoke=\${8##*:}" ]]
   context="\${11}"
   [[ -f "$6" && ! -e "$context/local" && ! -e "$context/private" && $(cat "$context/tracked") == committed ]]
   echo "$8" >> "$HOME/built"
   echo owned > "$HOME/\${8##*/}"
   if [[ $CASE == build-failure ]]; then exit 1; fi ;;
 "run --rm")
   [[ "$*" == *"--pull=never --platform linux/amd64 --user 1000:1000 --network none"* ]]
   [[ $CASE != run-failure ]] ;;
 "image rm")
   [[ $4 == --no-prune ]]
   [[ $(cat "$HOME/\${3##*/}") == owned ]]
   echo "$3" >> "$HOME/removed"
   rm "$HOME/\${3##*/}" ;;
 *) exit 1 ;;
esac
`;

function fixture(dir: string, file: string, mode: string) {
	const bin = join(dir, "bin");
	const temp = join(dir, "tmp");
	mkdirSync(bin);
	mkdirSync(temp);
	// An allowlist PATH with no access to the host Docker executable.
	for (const cmd of ["git", "tar", "cat", "dirname", "basename", "tr", "mktemp", "mkdir", "rm"]) {
		const path = Bun.which(cmd);
		if (!path) throw Error(cmd);
		symlinkSync(path, join(bin, cmd));
	}
	writeFileSync(join(bin, "docker"), fake, { mode: 0o700 });
	const options = {
		cwd: dir,
		env: { HOME: dir, TMPDIR: temp, PATH: bin, CASE: mode, GIT_CONFIG_NOSYSTEM: "1" },
	};
	function git(...args: string[]) {
		const r = Bun.spawnSync([join(bin, "git"), ...args], options);
		expect(r.exitCode).toBe(0);
	}
	mkdirSync(join(dir, "deploy/upcloud"), { recursive: true });
	mkdirSync(join(dir, "deploy/docker"));
	copyFileSync(join(import.meta.dir, "../../", file), join(dir, file));
	for (const path of [
		"tracked",
		"Dockerfile",
		"deploy/docker/Dockerfile.agent",
		"deploy/docker/Dockerfile.workspace-init",
	])
		writeFileSync(join(dir, path), "committed");
	writeFileSync(join(dir, ".gitignore"), "private\n");
	git("init", "-q");
	git("add", ".");
	git("-c", "user.name=test", "-c", "user.email=pilot@example.invalid", "commit", "-qm", "fixture");
	for (const path of ["tracked", "local", "private"]) writeFileSync(join(dir, path), "excluded");
	return { temp, options };
}

function smoke(mode: string) {
	const dir = mkdtempSync(join(tmpdir(), "uks-smoke-"));
	const file = "deploy/upcloud/smoke-images.sh";
	try {
		const { temp, options } = fixture(dir, file, mode);
		const r = Bun.spawnSync(["/bin/bash", file], options);
		expect(readdirSync(temp)).toEqual([]);
		const log = (name: string) => readFileSync(join(dir, name), "utf8").trim().split("\n");
		const actions = log("actions");
		expect(actions.slice(0, 3)).toEqual([
			"image ls",
			"image ls",
			...(mode === "collision" ? [] : ["image ls"]),
		]);
		if (mode === "collision") expect(actions).toHaveLength(2);
		else {
			const built = log("built");
			expect(built).toHaveLength(mode === "build-failure" ? 1 : 3);
			expect(log("removed")).toEqual(built);
			for (const tag of built) expect(tag).toMatch(/^warren-smoke\/warren[-a-z]*:tmp\.[a-z0-9]+$/);
			expect(actions.filter((s) => s === "run --rm")).toHaveLength(
				mode === "success" ? 3 : mode === "run-failure" ? 1 : 0,
			);
			expect(
				actions.every((s) => ["image ls", "image rm", "build --platform", "run --rm"].includes(s)),
			).toBe(true);
			return { code: r.exitCode, built };
		}
		return { code: r.exitCode, built: [] };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test("only committed files are built with disposable, distinct per-run tags", () => {
	const first = smoke("success");
	const second = smoke("success");
	expect([first.code, second.code]).toEqual([0, 0]);
	expect(first.built).not.toEqual(second.built);
});
for (const mode of ["collision", "run-failure", "build-failure"])
	test(`smoke preserves unrelated images on ${mode}`, () => expect(smoke(mode).code).not.toBe(0));
