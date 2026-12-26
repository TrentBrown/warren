// Bind a note before Commander can take its text for a global option (such
// as the -V prefix) or a list filter. Keep help and answer flags separate.
// Only the root's --json and --output options can precede the command.
export function bindQuestionNotes(argv: string[]): string[] {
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
		const next = args[i + 1];
		if (args[i] !== "--note" || !next?.startsWith("-")) continue;
		if (/^(?:-h|-V|--|--(?:version|help|json|note|option|url|token|output))$/.test(next)) continue;
		// Quoting disappears before parsing. An attached choice, filter or
		// credential is still a switch even if its value contains spaces.
		// Recognize prose about note/output syntax only when it has words
		// after the assignment. Use --note=TEXT for a literal switch.
		if (/^--[\w-]+=/.test(next) && !/^--(?:note|output)=\S+\s+\S/.test(next)) continue;
		args.splice(i, 2, `--note=${next}`);
	}
	return args;
}
