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

/** A placeholder at the start of a word, such as `<this-skill-dir>`, not a redirection. */
const PLACEHOLDER = /^<[\w-]+>/;

/** Shell operators that end a simple command or redirect it, outside quotes. */
const OPERATORS = new Set(["|", ";", "&", "<", ">", "(", ")", "`"]);

/** A trailing stdin feed: a heredoc marker or a here-string. */
const STDIN_FEED = /\s+(?:<<-?\s*(['"]?)\w+\1|<<<\s*(?:"[^"]*"|'[^']*'|\S+))$/;

/**
 * The word `warren` or `gatereeve` anywhere in the line, bare or quoted
 * (a path such as `~/src/warren` is an argument, and a path-qualified first
 * word is refused by {@link QUALIFIED_HEAD}). Any such line must be a plain
 * command, unless its first word is a {@link NAMING_HEADS} command that only
 * names them as arguments. A larger word (`warren-coordinator@warren`,
 * `TrentBrown/warren.git`, `src/warren/x`) is not a mention. A skill
 * helper (`dispatch.sh`, by path or by name) is a mention too, so it must be run
 * directly, never through an interpreter such as `sh`.
 */
const MENTION =
	/(?<![\w@./-])(?:warren|gatereeve)(?![\w@./-])|(?<![\w.-])(?:dispatch|wait-workflow)\.sh(?![\w.-])/;

/** A first word that runs warren or gatereeve by a path or in quotes. */
const QUALIFIED_HEAD = /(?:^|\/)(?:warren|gatereeve)$/;

/** Commands that may name `warren` as an argument: plugin managers and git. */
const NAMING_HEADS = new Set(["claude", "codex", "git"]);

interface Scan {
	/** Index where an unquoted `#` comment starts, or the text length. */
	readonly commentAt: number;
	/** The first shell syntax outside a plain word (operator or substitution), or null. */
	readonly syntax: string | null;
}

/**
 * Read a line once, tracking quotes as the shell does: the first unquoted
 * `#` that starts a word begins a comment; an unquoted operator, or a `$(`
 * or backtick anywhere outside single quotes, is shell syntax.
 */
function scanLine(text: string): Scan {
	let quote: string | null = null;
	let syntax: string | null = null;
	for (let i = 0; i < text.length; i++) {
		const step = scanChar(text, i, quote);
		if (step.comment) return { commentAt: i, syntax };
		quote = step.quote;
		syntax ??= step.syntax;
		i += step.skip;
	}
	return { commentAt: text.length, syntax };
}

interface Step {
	readonly quote: string | null;
	readonly syntax: string | null;
	/** Extra characters this step consumed. */
	readonly skip: number;
	readonly comment: boolean;
}

/** `$(` or a backtick at `i`: a substitution, which runs outside single quotes. */
function substitutionAt(text: string, i: number): string | null {
	if (text.startsWith("$(", i)) return "$(";
	return text[i] === "`" ? "`" : null;
}

/** One character of {@link scanLine}, given the quote state before it. */
function scanChar(text: string, i: number, quote: string | null): Step {
	const ch = text[i] ?? "";
	const plain = { quote, syntax: null, skip: 0, comment: false };
	if (quote === "'") return { ...plain, quote: ch === "'" ? null : quote };
	if (ch === "\\") return { ...plain, skip: 1 };
	const substitution = substitutionAt(text, i);
	if (substitution) return { ...plain, syntax: substitution };
	if (quote === '"') return { ...plain, quote: ch === '"' ? null : quote };
	if (ch === "'" || ch === '"') return { ...plain, quote: ch };
	return unquotedChar(text, i, plain);
}

/** An unquoted character: a comment start, a placeholder, an operator, or plain text. */
function unquotedChar(text: string, i: number, plain: Step): Step {
	const ch = text[i] ?? "";
	const wordStart = i === 0 || /\s/.test(text[i - 1] ?? "");
	if (ch === "#" && wordStart) return { ...plain, comment: true };
	const placeholder = wordStart ? text.slice(i).match(PLACEHOLDER)?.[0] : undefined;
	if (placeholder) return { ...plain, skip: placeholder.length - 1 };
	return OPERATORS.has(ch) ? { ...plain, syntax: ch } : plain;
}

function commentStart(text: string): number {
	return scanLine(text).commentAt;
}

/**
 * The terminator of a heredoc that feeds a bare `warren` or `gatereeve`
 * command on this line (a steer message), or null. The opener must end the
 * line outside its comment; a here-string (`<<<`) is not a heredoc.
 */
export function stdinHeredoc(text: string): string | null {
	const code = text.slice(0, commentStart(text)).trim();
	if (!/^(?:warren|gatereeve)\s/.test(code)) return null;
	return code.match(/(?<!<)<<(?!<)-?\s*(['"]?)(\w+)\1$/)?.[2] ?? null;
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
	// A shell word is a run of quoted and unquoted parts: `--reason="two words"`
	// is one word, `--reason=two words` once the shell removes the quotes.
	const re = /(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s"']+)+/g;
	return [...text.matchAll(re)].map((m) => ({
		text: m[0].replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g, (_, d, q) => d ?? q ?? ""),
		quoted: /["']/.test(m[0]),
	}));
}

function commandKind(head: Word): CommandKind | null {
	// A helper may be quoted (`"$DIR/scripts/dispatch.sh"`); warren and
	// gatereeve must be bare words.
	const file = head.text.split("/").pop();
	if (file === "dispatch.sh") return "dispatch";
	if (file === "wait-workflow.sh") return "wait-workflow";
	if (head.quoted) return null;
	if (head.text === "warren" || head.text === "gatereeve") return head.text;
	return null;
}

function isPathProbe(head: Word, rest: readonly Word[]): boolean {
	return !head.quoted && head.text === "command" && rest[0]?.text === "-v" && rest.length === 2;
}

/**
 * Whether a line with a non-helper first word leaves warren alone: it never
 * names warren, or a plugin manager or git names it as one plain argument.
 * A naming head joined to more commands (`git pull && warren …`) is not.
 */
function isNonCommand(head: Word, code: string, syntax: string | null): boolean {
	if (QUALIFIED_HEAD.test(head.text)) return false;
	if (!MENTION.test(code)) return true;
	return !head.quoted && NAMING_HEADS.has(head.text) && syntax === null;
}

/** Classify one fenced line under the strict rule. */
export function classifyLine(text: string): CommandLineKind {
	const code = commandText(text);
	const { syntax } = scanLine(code);
	const [head, ...rest] = wordsOf(code);
	if (head === undefined || isPathProbe(head, rest)) return { kind: "other" };
	const kind = commandKind(head);
	if (kind === null && isNonCommand(head, code, syntax)) return { kind: "other" };
	if (kind === null) {
		return {
			kind: "refused",
			reason: `"${head.text}" is not a bare warren, gatereeve or skill helper`,
		};
	}
	if (syntax !== null) return { kind: "refused", reason: `shell syntax "${syntax}"` };
	return { kind, args: rest.map((w) => (w.quoted ? `"${w.text}"` : w.text)) };
}
