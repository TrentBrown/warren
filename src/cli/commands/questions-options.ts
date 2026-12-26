// A bare --note followed by a Warren flag is ambiguous. Shell quoting
// cannot distinguish --note '--note=some text' from --note --note='some text'.
// Refuse both before Commander can consume global options or write an answer.
// The attached form --note=TEXT always carries one literal value.
const reserved =
	/^(?:--|-h|-V)$|^--(?:help|version|json|output|url|token|run|state|option|note)(?:=|$)/;

export function bindQuestionNotes(argv: string[]): string[] | null {
	// Only global output flags can precede the command.
	let start = 0;
	while (
		argv[start] === "--json" ||
		argv[start]?.startsWith("--output=") ||
		argv[start] === "--output"
	) {
		start += argv[start] === "--output" ? 2 : 1;
	}
	if (argv[start] !== "questions") return argv;
	const args = [...argv];
	for (let i = start + 1; i < args.length && args[i] !== "--"; i++) {
		if (args[i] !== "--note") continue;
		const text = args[i + 1];
		if (text === undefined || reserved.test(text)) return null;
		args.splice(i, 2, `--note=${text}`);
	}
	return args;
}
