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
			'doc.md:7: unknown warren command "coordinator shoe $CRD --json"',
		]);
		expect(check("warren coordinator --json")).toEqual([
			'doc.md:7: unknown warren command "coordinator --json"',
		]);
	});

	const REFUSED =
		/^doc\.md:7: not a plain command \(.+\); write one bare warren or gatereeve command$/;

	test("refuses a warren line that is more than one plain command", () => {
		for (const line of [
			"echo x | warren steer r - --kind guidance --json",
			"warren runs --json; warren steers r --json",
			"warren runs --json > out.json",
			"warren runs --json &>out.json",
			"warren runs --json --changed-since $(cat cursor.txt)",
			'warren steers "$(cat run.txt)" --json',
			"warren steers `cat run.txt` --json",
			"CRD=$(warren coordinator start --json)",
			'nohup warren wait --parent "$CRD" --json &',
			"WARREN_BASE_URL=x warren runs --json",
			"ls run_* | xargs warren show",
			'"/opt/bin/warren" runs --json',
			"~/.local/bin/warren coordinator list --json",
			"cd ~/src/warren && warren runs --json",
			"time gatereeve warren status wf --json",
			"if warren coordinator view --json; then",
			"if ! warren doctor --json; then",
			"{ warren runs --json; }",
			"timeout 60 warren runs --json",
			"sh -c 'warren runs --json'",
			"git -C ~/src/warren pull && warren coordinator list --json",
			"codex plugin list --marketplace warren; warren runs --json",
		]) {
			const problems = check(line);
			expect(problems).toHaveLength(1);
			expect(problems[0]).toMatch(REFUSED);
		}
	});

	test("allows a trailing comment, heredoc marker or here-string", () => {
		expect(check("warren runs --json # warren runs lists workers")).toEqual([]);
		expect(check("warren steer r - --kind answer --json <<'EOF'")).toEqual([]);
		expect(check('warren login --url https://w.example --json <<< "$T"')).toEqual([]);
	});

	test("ignores lines where warren is not the command", () => {
		expect(check("codex plugin list --marketplace warren")).toEqual([]);
		expect(check("git clone https://github.com/TrentBrown/warren src")).toEqual([]);
		expect(check("claude plugin install warren-coordinator@warren --scope user")).toEqual([]);
		expect(check("command -v gatereeve")).toEqual([]);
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

	test("does not read a quoted multiword argument as a command path", () => {
		expect(check('warren "coordinator show" crd_1 --json')).toEqual([
			'doc.md:7: unknown warren command "coordinator show crd_1 --json"',
		]);
	});

	test("counts positional arguments against the command", () => {
		expect(check('warren runs list --parent "$CRD" --json')).toEqual([
			"doc.md:7: `warren runs` takes at most 0 arguments, got 1",
		]);
		expect(check('warren steer "$RUN" - --parent "$CRD" --kind guidance --json')).toEqual([]);
		expect(check('warren wait --parent "$CRD" --timeout 30m --json')).toEqual([]);
	});

	test("reads an inline quoted value and the -- end-of-options marker", () => {
		expect(check('warren cancel "$RUN" --reason="operator requested stop" --json')).toEqual([]);
		expect(check('warren show --json -- "$RUN"')).toEqual([]);
		expect(check('warren show --json -- "$RUN" extra')).toEqual([
			"doc.md:7: `warren show` takes at most 1 arguments, got 2",
		]);
	});

	test("does not read an option value as a flag or as --json", () => {
		expect(check('warren cancel "$RUN" --reason "-v broke it" --json')).toEqual([]);
		expect(check('warren cancel "$RUN" --reason "--json"')).toEqual([
			"doc.md:7: `warren cancel` without --json",
		]);
	});

	test("finds operators attached to quoted words and comments after inline quotes", () => {
		expect(check('git clone "$URL"; warren coordinator lst --json')[0]).toMatch(
			/not a plain command/,
		);
		expect(check('warren runs --json "$X"&& warren steers r --json')[0]).toMatch(
			/not a plain command/,
		);
		expect(check('warren cancel "$RUN" --reason="operator requested #32" --json')).toEqual([]);
	});

	test("checks a quoted helper path and a value given to a boolean switch", () => {
		expect(check('"$DIR/scripts/dispatch.sh" claude-code "$P" -p "$B" --nope')).toEqual([
			"doc.md:7: `warren run` has no flag --nope (dispatch.sh passes it on)",
		]);
		expect(check('warren tail "$RUN" --no-follow=true --json')).toEqual([
			"doc.md:7: `warren tail` flag --no-follow takes no value",
		]);
		expect(check('warren wait --parent="$CRD" --timeout=30m --json')).toEqual([]);
		expect(check('sh "$DIR/scripts/dispatch.sh" claude-code "$P" -p "$B" --nope')[0]).toMatch(
			/not a plain command/,
		);
		expect(check('sh dispatch.sh claude-code "$P" -p "$B" --nope')[0]).toMatch(
			/not a plain command/,
		);
		expect(check('./dispatch.sh claude-code "$P" -p "$B" --nope')).toEqual([
			"doc.md:7: `warren run` has no flag --nope (dispatch.sh passes it on)",
		]);
		expect(check('<d>/scripts/dispatch.sh claude-code p -p "$B" --help=yes')).toEqual([
			"doc.md:7: `warren run` flag --help takes no value",
		]);
	});

	test("requires the exact --json switch", () => {
		expect(check("warren runs --json=true")).toEqual([
			"doc.md:7: `warren runs` flag --json takes no value",
			"doc.md:7: `warren runs` without --json",
		]);
		expect(check('gatereeve warren answer "$WF" --option x --note "--json"')).toEqual([]);
	});

	test("treats a quoted --json as --json", () => {
		expect(
			check('gatereeve warren dispatch p --host-config c --grant g --request-id r "--json"'),
		).toEqual([
			"doc.md:7: `gatereeve warren dispatch` refuses --json; it prints JSON lines itself",
		]);
		expect(check('warren runs "--json"')).toEqual([]);
	});

	test("checks a whole quoted option word", () => {
		expect(check('warren cancel r "--reasn=two words" --json')).toEqual([
			"doc.md:7: `warren cancel` has no flag --reasn",
		]);
		expect(check('warren cancel r "--reason=two words" --json')).toEqual([]);
	});

	test("requires --json on gatereeve warren status", () => {
		expect(check('gatereeve warren status "$WF"')).toEqual([
			"doc.md:7: `gatereeve warren status` without --json",
		]);
		expect(check('gatereeve warren answer "$WF" --option x --note "y"')).toEqual([]);
	});
});

describe("extractCommandLines here-strings", () => {
	test("does not treat a here-string as a heredoc opener", () => {
		const md = [
			"```bash",
			'warren login --url https://w.example --json <<< "example-token"',
			"warren coordinator view --json",
			"```",
		].join("\n");
		expect(extractCommandLines(md, "f.md").map((l) => l.line)).toEqual([2, 3]);
	});
});

describe("extractCommandLines", () => {
	test("skips a warren command's heredoc body, the steer message", () => {
		const md = [
			"```bash",
			"warren steer r - --kind guidance --json <<'EOF'",
			"Please investigate why warren stalled",
			"EOF",
			"bash <<'EOF'",
			"warren coordinator view --json",
			"EOF",
			"```",
		].join("\n");
		const lines = extractCommandLines(md, "f.md");
		expect(lines.map((l) => l.line)).toEqual([2, 5, 6, 7]);
		expect(lines.flatMap((l) => checkCommandLine(l, surface))).toEqual([
			'f.md:6: unknown warren command "coordinator view --json"',
		]);
	});

	test("reads fenced lines, joins continuations and skips a steer body", () => {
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

	test("checks a command after a comment that shows heredoc syntax", () => {
		const md = [
			"```bash",
			"warren runs --json # steer with <<'EOF'",
			"warren coordinator view --json",
			"```",
		].join("\n");
		const lines = extractCommandLines(md, "f.md");
		expect(lines.map((l) => l.line)).toEqual([2, 3]);
		expect(lines.flatMap((l) => checkCommandLine(l, surface))).toEqual([
			'f.md:3: unknown warren command "coordinator view --json"',
		]);
	});
});
