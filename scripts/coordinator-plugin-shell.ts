/**
 * The small shell reader behind the coordinator plugin's drift check
 * (`check-coordinator-plugin.ts`, warren#32).
 *
 * It splits one fenced command line into simple commands, so the check can
 * hold every `warren` and `gatereeve` invocation to the CLI. It is not a
 * shell parser: it covers the forms documentation uses (pipes, lists,
 * redirections, `$(…)` and backtick substitutions, `VAR=x` prefixes and
 * wrappers such as `nohup`). The check fails closed on anything else, by
 * comparing {@link commandMentions} with the commands it attributed.
 */

/** Words that separate simple commands. */
const SEPARATORS = new Set(["|", "||", "&&", ";", "&", "(", ")", "{", "}", "!"]);

/** List operators, which never occur inside a redirection (`out.json;`). */
const LIST_OPERATOR = /(\|\||&&|;)/;

/** Pipe, background and grouping operators, split out when attached to a word. */
const OPERATOR = /([|&()])/;

/** Words that run the next word as the command: `nohup warren ...`, `time warren ...`. */
const WRAPPERS = new Set(["nohup", "time", "exec", "command", "env", "builtin"]);

/**
 * A redirection word: an operator with its target attached (`>out.json`,
 * `2>&1`, `&>log`, `>|out`, `<<'EOF'`) or alone (`>`, `2>`, `<<`), when the
 * target is the next word. `<dir>/x` is a placeholder path, not one.
 */
const REDIRECT = /^(?:\d?(?:>>?\|?|>&)|&>>?|<<-?|<$)(.*)$/;

/** The placeholder a substitution leaves in its outer command. */
const SUBSTITUTION = "__substitution__";

/** Index where an unquoted `#` comment starts, or the text length. */
function commentStart(text: string): number {
	const re = /"(?:[^"\\]|\\.)*"|'[^']*'|(\S+)/g;
	for (const match of text.matchAll(re)) {
		if (match[1]?.startsWith("#")) return match.index ?? text.length;
	}
	return text.length;
}

/** The text without its trailing comment. */
export function stripComment(text: string): string {
	return text.slice(0, commentStart(text));
}

/**
 * Lift `$(…)` and backtick substitutions out of a line. The outer command
 * keeps a placeholder word, so the options after a substitution stay on it;
 * each substitution's body is returned to be read as its own command line.
 */
export function liftSubstitutions(text: string): { outer: string; inner: string[] } {
	const inner: string[] = [];
	let outer = "";
	let quote: string | null = null;
	let i = 0;
	while (i < text.length) {
		const ch = text[i] ?? "";
		quote = nextQuote(quote, ch);
		const opener = quote === "'" ? null : substitutionOpener(text, i);
		if (opener === null) {
			outer += ch;
			i++;
			continue;
		}
		const end = substitutionEnd(text, i + opener.length, opener);
		inner.push(text.slice(i + opener.length, end));
		outer += ` ${SUBSTITUTION} `;
		i = end + 1;
	}
	return { outer, inner };
}

/** The quoting state after `ch`: substitutions run outside quotes and inside double quotes. */
function nextQuote(quote: string | null, ch: string): string | null {
	if (quote === null) return ch === "'" || ch === '"' ? ch : null;
	return ch === quote ? null : quote;
}

/** `$(` or a backtick starting at `i`, else null. */
function substitutionOpener(text: string, i: number): string | null {
	if (text.startsWith("$(", i)) return "$(";
	return text[i] === "`" ? "`" : null;
}

/** Index of the character that closes a substitution opened just before `from`. */
function substitutionEnd(text: string, from: number, opener: string): number {
	if (opener === "`") {
		const close = text.indexOf("`", from);
		return close === -1 ? text.length : close;
	}
	let depth = 1;
	for (let j = from; j < text.length; j++) {
		if (text[j] === "(") depth++;
		if (text[j] === ")" && --depth === 0) return j;
	}
	return text.length;
}

/** Split an unquoted word around the control operators attached to it. */
function splitOperators(word: string): string[] {
	return word
		.split(LIST_OPERATOR)
		.flatMap((part) => (REDIRECT.test(part) ? [part] : part.split(OPERATOR)))
		.filter((part) => part !== "");
}

/** The words of a shell line, quoted words kept whole and marked, up to a comment. */
function shellWords(text: string): string[] {
	const words: string[] = [];
	const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
	for (const match of stripComment(text).matchAll(re)) {
		if (match[3] === undefined) words.push(`"${match[1] ?? match[2] ?? ""}"`);
		else words.push(...splitOperators(match[3]));
	}
	return words;
}

/** Drop the words that come before the command itself: `VAR=x` assignments and wrappers. */
function commandWords(segment: string[]): string[] {
	let i = 0;
	while (i < segment.length && (/^\w+=/.test(segment[i] ?? "") || WRAPPERS.has(segment[i] ?? "")))
		i++;
	return segment.slice(i);
}

/** Split substitution-free text into simple commands. */
function segmentsOf(text: string): string[][] {
	const segments: string[][] = [[]];
	let skipTarget = false;
	for (const word of shellWords(text)) {
		if (SEPARATORS.has(word)) {
			segments.push([]);
			skipTarget = false;
		} else if (skipTarget) {
			skipTarget = false;
		} else {
			const redirect = word.match(REDIRECT);
			if (redirect) skipTarget = redirect[1] === "";
			else segments[segments.length - 1]?.push(word);
		}
	}
	return segments.map(commandWords).filter((segment) => segment.length > 0);
}

/** Split a shell line into simple commands, substitutions included (quotes and comments handled). */
export function shellSegments(text: string): string[][] {
	const { outer, inner } = liftSubstitutions(stripComment(text));
	return [...segmentsOf(outer), ...inner.flatMap((body) => shellSegments(body))];
}

/** Whether a command word names `name`, bare or by path (`~/.local/bin/warren`). */
export function isCommand(word: string, name: string): boolean {
	return word === name || word.endsWith(`/${name}`);
}

/**
 * How many times a line runs `name` as a command word followed by a
 * subcommand, outside its comment. `warren` right after `gatereeve` is
 * GateReeve's subcommand, not the Warren CLI.
 */
export function commandMentions(text: string, name: string): number {
	const pattern = new RegExp(`(?<!gatereeve)(?:^|[^\\w.-])${name}\\s+[a-z]`, "g");
	return [...stripComment(text).matchAll(pattern)].length;
}
