// In valid JSON each colon outside a string introduces exactly one member.
// Duplicate keys (including escaped spellings) make JSON.parse discard at
// least one member. Never trust a response that lost information this way.
export function parseUniqueJson(
	text: string,
	checkNumber?: (value: number, source?: string) => void,
): unknown {
	let members = 0;
	const value = JSON.parse(text, (_key: string, item: unknown, context?: { source?: string }) => {
		if (typeof item === "number") checkNumber?.(item, context?.source);
		if (item && typeof item === "object" && !Array.isArray(item))
			members += Object.keys(item).length;
		return item;
	});
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		if (quoted && text[i] === "\\") i++;
		else if (text[i] === '"') quoted = !quoted;
		else if (!quoted && text[i] === ":") members--;
	}
	if (members !== 0) throw new Error("ambiguous JSON");
	return value;
}
