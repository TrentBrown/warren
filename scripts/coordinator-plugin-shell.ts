/**
 * The strict line rule behind the coordinator plugin's drift check
 * (`check-coordinator-plugin.ts`, warren#32).
 *
 * A fenced line that names `warren` or `gatereeve` must be one plain
 * command: `warren …`, `gatereeve warren …`, or one of the skill's helpers
 * (`…/dispatch.sh`, `…/wait-workflow.sh`). It may end with a comment and
 * with a stdin feed (a heredoc marker or a here-string). Anything else that
 * names them (pipes, lists, redirections, substitutions, wrappers,
 * assignments, a quoted or path-qualified executable) is refused, so the
 * check never has to parse shell. `command -v <name>` is allowed as a PATH
 * probe: it runs nothing.
 */

/** A parsed fenced line. */
export type CommandLineKind =
	| {
			readonly kind: "warren" | "gatereeve" | "dispatch" | "wait-workflow";
			readonly args: string[];
	  }
	| { readonly kind: "other" }
	| { readonly kind: "refused"; readonly reason: string };

type CommandKind = "warren" | "gatereeve" | "dispatch" | "wait-workflow";

/** A word that is a placeholder, such as `<this-skill-dir>/scripts/x`, not a redirection. */
const PLACEHOLDER = /^<[\w-]+>/;

/** Characters that make an unquoted word shell syntax rather than a plain argument. */
const SHELL_SYNTAX = /[|;&<>()`]|\$\(/;

/** A trailing stdin feed: a heredoc marker or a here-string. */
const STDIN_FEED = /\s+(?:<<-?\s*(['"]?)\w+\1|<<<\s*(?:"[^"]*"|'[^']*'|\S+))$/;

/**
 * `warren` or `gatereeve` in command position: the first word, or the word
 * after a shell operator, a wrapper (`nohup`, `xargs`, …) or a `VAR=x`
 * assignment, bare, quoted or path-qualified. An argument such as
 * `--marketplace warren` is not a command.
 */
const MENTION =
	/(?:^|[|;&(`]|\$\(|\b(?:nohup|time|exec|command|env|xargs|sudo|builtin|watch)\s+|\b\w+=\S*\s+)\s*['"]?(?:[^\s'"]*\/)?(?:warren|gatereeve)(?![\w@.-])/;

/** Index where an unquoted `#` comment starts, or the text length. */
function commentStart(text: string): number {
	const re = /"(?:[^"\\]|\\.)*"|'[^']*'|(\S+)/g;
	for (const match of text.matchAll(re)) {
		if (match[1]?.startsWith("#")) return match.index ?? text.length;
	}
	return text.length;
}

/** The line without its comment and its trailing stdin feed. */
export function commandText(text: string): string {
	return text.slice(0, commentStart(text)).trimEnd().replace(STDIN_FEED, "");
}

interface Word {
	readonly text: string;
	readonly quoted: boolean;
}

/** The words of a line, quotes removed and marked. */
function wordsOf(text: string): Word[] {
	const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
	return [...text.matchAll(re)].map((m) => ({
		text: m[3] ?? m[1] ?? m[2] ?? "",
		quoted: m[3] === undefined,
	}));
}

/** Why a word makes the line more than one plain command, or null. */
function syntaxIn(word: Word): string | null {
	if (word.quoted) return /\$\(|`/.test(word.text) ? `a substitution in "${word.text}"` : null;
	if (PLACEHOLDER.test(word.text)) return null;
	return SHELL_SYNTAX.test(word.text) ? `shell syntax "${word.text}"` : null;
}

function commandKind(head: Word): CommandKind | null {
	if (head.quoted) return null;
	if (head.text === "warren" || head.text === "gatereeve") return head.text;
	if (head.text.endsWith("/dispatch.sh")) return "dispatch";
	if (head.text.endsWith("/wait-workflow.sh")) return "wait-workflow";
	return null;
}

function isPathProbe(head: Word, rest: readonly Word[]): boolean {
	return !head.quoted && head.text === "command" && rest[0]?.text === "-v" && rest.length === 2;
}

/** Classify one fenced line under the strict rule. */
export function classifyLine(text: string): CommandLineKind {
	const [head, ...rest] = wordsOf(commandText(text));
	if (head === undefined || isPathProbe(head, rest)) return { kind: "other" };
	const kind = commandKind(head);
	if (kind === null && !MENTION.test(commandText(text))) return { kind: "other" };
	if (kind === null) {
		return {
			kind: "refused",
			reason: `"${head.text}" is not a bare warren, gatereeve or skill helper`,
		};
	}
	for (const word of rest) {
		const syntax = syntaxIn(word);
		if (syntax) return { kind: "refused", reason: syntax };
	}
	return { kind, args: rest.map((w) => (w.quoted ? `"${w.text}"` : w.text)) };
}
