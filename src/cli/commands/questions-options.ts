import { OUTPUT_MODES, parseOutputMode } from "../output.ts";

// A bare --note followed by a Warren flag is ambiguous. Shell quoting
// cannot distinguish --note '--note=some text' from --note --note='some text'.
// Refuse both before Commander can consume global options or write an answer.
// The attached form --note=TEXT always carries one literal value.
const valueFlags = new Set([
	"--note",
	"--option",
	"--run",
	"--state",
	"--token",
	"--url",
	"--output",
]);
const switches = new Set(["--help", "--version", "--json"]);

function reserved(text: string): boolean {
	if (text === "--" || text === "-h" || text === "-V") return true;
	const name = text.split("=", 1)[0] ?? "";
	return valueFlags.has(name) || switches.has(name);
}

function isQuestionCommand(argv: string[]): boolean {
	// Only global output flags can precede the command.
	let start = 0;
	while (
		argv[start] === "--json" ||
		argv[start]?.startsWith("--output=") ||
		argv[start] === "--output"
	) {
		start += argv[start] === "--output" && argv[start + 1] !== "questions" ? 2 : 1;
	}
	return argv[start] === "questions";
}

const outputError = `--output requires a mode (${OUTPUT_MODES.join("|")})`;

function missingValue(flag: string) {
	return {
		error:
			flag === "--output"
				? outputError
				: `${flag} needs a value. Use ${flag}=TEXT to pass a literal flag.`,
	};
}

// Commander keeps only the last --output. Validate each occurrence so a
// later valid mode cannot hide an earlier error in an immutable answer.
function checkOutput(args: string[]): string | undefined {
	const end = args.indexOf("--");
	const options = end < 0 ? args : args.slice(0, end);
	const json = options.includes("--json");
	for (const [i, flag] of options.entries()) {
		if (flag !== "--output" && !flag.startsWith("--output=")) continue;
		const mode = flag === "--output" ? options[i + 1] : flag.slice("--output=".length);
		if (mode === undefined || parseOutputMode(mode) === null) return outputError;
		if (json && mode !== "json") return "--json can only be combined with --output json";
	}
	return undefined;
}

export function bindQuestionNotes(argv: string[]): string[] | { error: string } {
	if (!isQuestionCommand(argv)) return argv;
	const args = [...argv];
	for (let i = 0; i < args.length && args[i] !== "--"; i++) {
		const flag = args[i];
		if (!flag || !valueFlags.has(flag)) continue;
		// Check all value-taking options before binding. Otherwise an incomplete
		// --token or --url could consume the entire note as its own argument.
		const text = args[i + 1];
		if (text === undefined || reserved(text)) return missingValue(flag);
		if (flag === "--note") args.splice(i, 2, `--note=${text}`);
		else i++;
	}
	const error = checkOutput(args);
	return error ? { error } : args;
}
