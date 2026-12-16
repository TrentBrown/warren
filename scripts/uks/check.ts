// Only messages authored here or at a check site may reach the terminal.
export class RehearsalFailure extends Error {}

export function check(ok: unknown, message: string): asserts ok {
	if (!ok) throw new RehearsalFailure(message);
}

export function only<T>(values: T[], message: string): T {
	const [item] = values;
	check(values.length === 1 && item !== undefined, message);
	return item;
}
