import { z, type ZodRawShape } from 'zod';
import type { Tool } from '../../src/runtime/tool.ts';

// Applies a tool's own schema defaults to a partial argument object, producing
// exactly what the handler receives once the SDK has parsed the call. Calling
// `handle` with a bare literal instead skips that parse, so a test asserting a
// defaulted value proves only that the handler's own fallback fired, never that
// the schema declares the default it documents.
//
// Parses against the tool's static schema, so the per-call `wiki` argument that
// register() merges in at registration time is not accepted here. A test driving
// dispatch()'s wiki resolution has to pass its args directly.
//
// A loose object: contract-driven tools keep only their static core arguments
// in `inputSchema` — the wiki contract's fields arrive dynamically and are
// validated by the registered JSON Schema, so the test helper must keep them
// in the parsed object instead of stripping unknown keys.
export function toolArgs<TSchema extends ZodRawShape>(
	tool: Tool<TSchema>,
	input: Record<string, unknown>,
): z.infer<z.ZodObject<TSchema>> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- loose parse keeps the dynamic contract fields at runtime
	return z.looseObject(tool.inputSchema).parse(input) as z.infer<z.ZodObject<TSchema>>;
}
