import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	COMMAND_DOCS,
	checkCommandLine,
	checkCoordinatorPlugin,
	checkPackages,
	extractCommandLines,
	loadCliSurface,
} from "./check-coordinator-plugin.ts";
import { shellSegments } from "./coordinator-plugin-shell.ts";

const REPO_ROOT = resolve(import.meta.dir, "..");
const surface = loadCliSurface();
const SKILL = COMMAND_DOCS[0];
const roots: string[] = [];

/** A copy of the files the guard reads, so a test can plant one defect. */
function copyTree(): string {
	const root = mkdtempSync(join(tmpdir(), "coordinator-plugin-"));
	roots.push(root);
	for (const dir of ["plugin-src", "plugins", ".claude-plugin", ".agents/plugins", "docs"]) {
		cpSync(join(REPO_ROOT, dir), join(root, dir), { recursive: true });
	}
	return root;
}

function plant(root: string, file: string, from: string, to: string): void {
	const abs = join(root, file);
	const text = readFileSync(abs, "utf8");
	expect(text).toContain(from);
	writeFileSync(abs, text.replace(from, to));
}

function check(text: string): string[] {
	return checkCommandLine({ file: "doc.md", line: 7, text }, surface);
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("checkCoordinatorPlugin", () => {
	test("passes the committed tree", () => {
		expect(checkCoordinatorPlugin(REPO_ROOT, surface)).toEqual([]);
	});

	test("fails a planted unknown flag, naming the file and line", () => {
		const root = copyTree();
		plant(root, SKILL, "warren coordinator list --json", "warren coordinator list --bogus --json");
		const problems = checkCoordinatorPlugin(root, surface);
		expect(problems).toHaveLength(1);
		expect(problems[0]).toMatch(
			new RegExp(`^${SKILL}:\\d+: \`warren coordinator list\` has no flag --bogus$`),
		);
	});

	test("fails a planted unknown command", () => {
		const root = copyTree();
		plant(root, SKILL, "warren coordinator show", "warren coordinators show");
		expect(checkCoordinatorPlugin(root, surface)).toEqual([
			expect.stringMatching(/: unknown warren command "coordinators show/),
		]);
	});

	test("fails a planted missing --json", () => {
		const root = copyTree();
		plant(root, SKILL, 'warren coordinator show "$CRD" --json', 'warren coordinator show "$CRD"');
		expect(checkCoordinatorPlugin(root, surface)).toEqual([
			expect.stringMatching(/: `warren coordinator show` without --json$/),
		]);
	});

	test("fails a planted unknown subcommand under the coordinator group", () => {
		const root = copyTree();
		plant(
			root,
			SKILL,
			'warren coordinator show "$CRD" --json',
			'warren coordinator view "$CRD" --json',
		);
		expect(checkCoordinatorPlugin(root, surface)).toEqual([
			expect.stringMatching(/: unknown warren command "coordinator view/),
		]);
	});

	test("fails a planted --json on a GateReeve dispatch line", () => {
		const root = copyTree();
		plant(root, SKILL, '--request-id "$REQ"', '--request-id "$REQ" --json');
		expect(checkCoordinatorPlugin(root, surface)).toEqual([
			expect.stringMatching(/: `gatereeve warren dispatch` refuses --json/),
		]);
	});
});

describe("checkPackages", () => {
	test("fails a manifest version that disagrees", () => {
		const root = copyTree();
		plant(root, "plugins/codex/warren-coordinator/.codex-plugin/plugin.json", '"0.1.0"', '"0.2.0"');
		expect(checkPackages(root)).toEqual(["manifests disagree on version"]);
	});

	test("fails a catalog that points at no plugin directory", () => {
		const root = copyTree();
		plant(
			root,
			".claude-plugin/marketplace.json",
			"./plugins/claude/warren-coordinator",
			"./nowhere",
		);
		expect(checkPackages(root)).toEqual(["nowhere/.claude-plugin/plugin.json: missing"]);
	});

	test("fails a skill renamed in its front matter", () => {
		const root = copyTree();
		plant(root, SKILL, "name: coordinator", "name: coordinate");
		expect(checkPackages(root)).toEqual([`${SKILL}: front matter name is not coordinator`]);
	});
});

describe("checkCommandLine", () => {
	test("accepts a warren line with known flags and --json", () => {
		expect(check('warren wait --parent "$CRD" --changed-since "$C" --timeout 30m --json')).toEqual(
			[],
		);
	});

	test("requires a literal --json, even with --output json or --help", () => {
		expect(check("warren runs --output json")).toEqual(["doc.md:7: `warren runs` without --json"]);
		expect(check("warren steer --help")).toEqual(["doc.md:7: `warren steer` without --json"]);
	});

	test("accepts a negated-only flag as written and rejects its positive form", () => {
		expect(check('warren tail "$RUN" --no-follow --json')).toEqual([]);
		expect(check('warren tail "$RUN" --follow --json')).toEqual([
			"doc.md:7: `warren tail` has no flag --follow",
		]);
	});

	test("rejects an unknown subcommand under a known group", () => {
		expect(check('warren coordinator shoe "$CRD" --json')).toEqual([
			'doc.md:7: unknown warren command "coordinator shoe "$CRD" --json"',
		]);
		expect(check("warren coordinator --json")).toEqual([
			'doc.md:7: unknown warren command "coordinator --json"',
		]);
	});

	test("checks every warren segment of a pipeline", () => {
		expect(check("echo x | warren steer run_1 - --kind guidance && warren runs --json")).toEqual([
			"doc.md:7: `warren steer` without --json",
		]);
	});

	test("checks flags that follow a redirection and its target", () => {
		expect(check("warren runs --json > out.json --bogus")).toEqual([
			"doc.md:7: `warren runs` has no flag --bogus",
		]);
		expect(check("warren runs --json >out.json 2>&1 --bogus")).toEqual([
			"doc.md:7: `warren runs` has no flag --bogus",
		]);
		expect(check("warren runs --json 2> err.log --nope")).toEqual([
			"doc.md:7: `warren runs` has no flag --nope",
		]);
	});

	test("checks a second command after an attached semicolon", () => {
		expect(check("warren runs --json >out.json; warren coordinator view --json")).toEqual([
			'doc.md:7: unknown warren command "coordinator view --json"',
		]);
		expect(check("warren runs --json; warren steers r --bogus --json")).toEqual([
			"doc.md:7: `warren steers` has no flag --bogus",
		]);
	});

	test("checks commands behind substitutions, assignments and wrappers", () => {
		expect(check("CRD=$(warren coordinator start --bogus --json | jq -r .x)")).toEqual([
			"doc.md:7: `warren coordinator start` has no flag --bogus",
		]);
		expect(check('nohup warren wait --parent "$CRD" --json &')).toEqual([]);
		expect(check("WARREN_BASE_URL=x warren runs --nope --json")).toEqual([
			"doc.md:7: `warren runs` has no flag --nope",
		]);
		expect(check("time gatereeve warren status wf")).toEqual([
			"doc.md:7: `gatereeve warren status` without --json",
		]);
	});

	test("keeps the outer command's options after a substitution", () => {
		expect(check("warren runs --json --changed-since $(cat cursor.txt) --bogus")).toEqual([
			"doc.md:7: `warren runs` has no flag --bogus",
		]);
		expect(check('warren steers "$(cat run.txt)" --json')).toEqual([]);
		expect(check("warren steers `cat run.txt` --nope --json")).toEqual([
			"doc.md:7: `warren steers` has no flag --nope",
		]);
	});

	test("does not count a comment's words as commands", () => {
		expect(check("warren runs --json # warren runs lists workers")).toEqual([]);
	});

	test("reads &> and >| redirections and a path-invoked warren", () => {
		expect(check("warren runs --json &>out.json --bogus")).toEqual([
			"doc.md:7: `warren runs` has no flag --bogus",
		]);
		expect(check("warren runs --json >|out.json --nope")).toEqual([
			"doc.md:7: `warren runs` has no flag --nope",
		]);
		expect(check("~/.local/bin/warren coordinator list --bogus --json")).toEqual([
			"doc.md:7: `warren coordinator list` has no flag --bogus",
		]);
	});

	test("fails closed on a warren command it cannot attribute", () => {
		expect(check("ls run_* | xargs warren show --bogus")).toEqual([
			"doc.md:7: a `warren` command the check cannot parse; write it as a plain command",
		]);
		expect(check('echo "$(warren runs --bogus)"')).toEqual([
			"doc.md:7: `warren runs` has no flag --bogus",
			"doc.md:7: `warren runs` without --json",
		]);
		expect(check("git clone https://github.com/TrentBrown/warren.git ~/src/warren")).toEqual([]);
	});

	test("ignores redirections, heredoc markers and comments", () => {
		expect(check("warren runs --json > out.json 2>&1 # --bogus")).toEqual([]);
		expect(check("warren steer run_1 - --kind answer --json <<'EOF'")).toEqual([]);
	});

	test("checks dispatch.sh arguments against warren run", () => {
		expect(check('<dir>/scripts/dispatch.sh claude-code prj_1 -p "$B" --parent "$CRD"')).toEqual(
			[],
		);
		expect(check("<dir>/scripts/dispatch.sh a p --nope")).toEqual([
			"doc.md:7: `warren run` has no flag --nope (dispatch.sh passes it on)",
		]);
		expect(check("<dir>/scripts/dispatch.sh a p --json")).toEqual([
			"doc.md:7: dispatch.sh adds --json itself",
		]);
	});

	test("requires --json on gatereeve warren status", () => {
		expect(check('gatereeve warren status "$WF"')).toEqual([
			"doc.md:7: `gatereeve warren status` without --json",
		]);
		expect(check('gatereeve warren answer "$WF" --option x --note "y"')).toEqual([]);
	});
});

describe("extractCommandLines", () => {
	test("reads fenced lines, joins continuations and skips heredoc bodies", () => {
		const md = [
			"text warren runs",
			"```bash",
			"warren runs \\",
			"  --json",
			"warren steer r - --kind guidance --json <<'EOF'",
			"warren not-a-command",
			"EOF",
			"```",
		].join("\n");
		expect(extractCommandLines(md, "f.md")).toEqual([
			{ file: "f.md", line: 3, text: "warren runs --json" },
			{ file: "f.md", line: 5, text: "warren steer r - --kind guidance --json <<'EOF'" },
		]);
	});
});

describe("shellSegments", () => {
	test("keeps quoted words whole and splits on operators", () => {
		expect(shellSegments("a \"b c\" | d 'e f' && g")).toEqual([
			["a", '"b c"'],
			["d", '"e f"'],
			["g"],
		]);
	});
});
