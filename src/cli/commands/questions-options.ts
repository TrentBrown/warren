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

function commandIndex(argv: string[]): number {
	// Only global output flags can precede the command.
	let start = 0;
	while (
		argv[start] === "--json" ||
		argv[start]?.startsWith("--output=") ||
		argv[start] === "--output"
	) {
		start += argv[start] === "--output" ? 2 : 1;
	}
	return start;
}

export function bindQuestionNotes(argv: string[]): string[] | { missing: string } {
	const start = commandIndex(argv);
	if (argv[start] !== "questions") return argv;
	const args = [...argv];
	for (let i = start + 1; i < args.length && args[i] !== "--"; i++) {
		const flag = args[i];
		if (!flag || !valueFlags.has(flag)) continue;
		// Check all value-taking options before binding. Otherwise an incomplete
		// --token or --url could consume the entire note as its own argument.
		const text = args[i + 1];
		if (text === undefined || reserved(text)) return { missing: flag };
		if (flag === "--note") args.splice(i, 2, `--note=${text}`);
		else i++;
	}
	return args;
}
