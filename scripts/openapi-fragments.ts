/**
 * Shared helpers for the OpenAPI fragment modules (`./openapi-coordinators.ts`,
 * `./openapi-steers.ts`): schema builders and the step that fills each
 * documented operation's status, inputs and bodies into the generated paths.
 */

export type JsonSchema = Record<string, unknown>;

type Operation = Record<string, unknown> & { responses: Record<string, Record<string, unknown>> };
export type PathItems = Record<string, Partial<Record<string, Operation>>>;

export const ref = (name: string): JsonSchema => ({ $ref: `#/components/schemas/${name}` });

export const envelope = (properties: Record<string, JsonSchema>): JsonSchema => ({
	type: "object",
	properties,
	required: Object.keys(properties),
});

export const json = (schema: JsonSchema) => ({ "application/json": { schema } });

/**
 * Fill each listed operation's success status, query parameters, request body
 * and response body into the generated paths. Used by every fragment module.
 */
export function withOperationDetails<T extends PathItems>(
	paths: T,
	operations: Record<string, Record<string, unknown>>,
): T {
	const out = structuredClone(paths) as PathItems;
	for (const [key, detail] of Object.entries(operations)) {
		const [method = "", path = ""] = key.split(" ");
		const op = out[path]?.[method];
		// Absent in a synthetic route list (the generator's unit tests); the real
		// spec is checked by openapi-coordinators.test.ts.
		if (op === undefined) continue;
		const status = (detail.status as string | undefined) ?? "200";
		const ok = {
			...(op.responses["200"] ?? {}),
			...(detail.body ? { content: json(detail.body as JsonSchema) } : {}),
		};
		const { "200": _ok, ...rest } = op.responses;
		op.responses = { [status]: ok, ...rest };
		if (detail.parameters)
			op.parameters = [
				...((op.parameters as unknown[]) ?? []),
				...(detail.parameters as unknown[]),
			];
		if (detail.requestBody) op.requestBody = detail.requestBody;
	}
	return out as T;
}
