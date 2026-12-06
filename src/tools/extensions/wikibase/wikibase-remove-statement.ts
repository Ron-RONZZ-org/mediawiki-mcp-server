import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { formatEditComment } from '../../../wikis/utils.ts';
import {
	claimHasValue,
	type ClaimRecord,
	readEntity,
	lostRemoveStatementResult,
} from './wikibaseWriteOutcome.ts';

/** Datatypes whose value this tool can match from a plain string. */
const MATCHABLE_DATATYPES: ReadonlySet<string> = new Set([
	'wikibase-item',
	'string',
	'external-id',
	'url',
]);

/** `wbremoveclaims` accepts up to 50 pipe-separated GUIDs in one edit. */
const MAX_CLAIMS_PER_CALL = 50;

const inputSchema = {
	entityId: z
		.string()
		.regex(/^[QqPpLl]\d+$/, 'Item, property or lexeme ID, such as Q42, P31 or L1')
		.describe(
			'The item, property or lexeme the statement belongs to. Other entity types, such as MediaInfo M-ids, are not supported.',
		),
	statementId: z
		.string()
		.min(1)
		.optional()
		.describe(
			'The claim GUID to remove, such as Q42$8f1a-…. Obtain it from wikibase-get-entity with statementIds=true. Cannot be combined with propertyId, value or all.',
		),
	propertyId: z
		.string()
		.regex(/^[Pp]\d+$/, 'Property ID, such as P31')
		.optional()
		.describe(
			'The property whose statements are removed. Omit only when statementId names the claim.',
		),
	value: z
		.string()
		.min(1)
		.optional()
		.describe(
			'Removes only the statements whose main value equals this: an item ID such as Q515 for a wikibase-item property, otherwise the literal string, identifier or URL. Omit with all=true to remove every statement of the property.',
		),
	all: z
		.boolean()
		.optional()
		.describe(
			'With propertyId and no value, removes every statement of that property. Required as a guard against an accidental property-wide deletion.',
		),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

interface PropertyResponse {
	datatype?: string;
	missing?: unknown;
}

interface RemoveClaimsResponse {
	claims?: { id?: string }[];
	pageinfo?: { lastrevid?: number };
}

export const wikibaseRemoveStatement: Tool<typeof inputSchema> = {
	name: 'wikibase-remove-statement',
	description:
		'Removes one or more statements from a Wikibase item, property or lexeme and returns the removed statement IDs and latest revision. Enabled only when the wiki is a Wikibase repository. Requires the edit right.\n\nThree ways to name what is removed. statementId removes that exact claim — read the entity with wikibase-get-entity and statementIds=true to get the GUID. propertyId plus value removes every statement of that property whose main value matches (an item ID for a wikibase-item property, otherwise the literal string, identifier or URL); the matching datatypes are string, external-id, url and wikibase-item. propertyId plus all=true removes every statement of the property, and is required because it is the dangerous form. All matched claims are removed in one edit, up to 50; a wider correction is narrowed by value or by repeating the call.\n\nThis is the correction counterpart of wikibase-add-statement, which only adds. wikibase-edit-entity can also remove a claim through a {"id":"…","remove":""} entry in its claims JSON, but requires the GUID in hand and edits the entity as a whole. When the wiki\'s response is lost, the tool re-reads the entity and reports whether the claims are gone before you retry.',
	inputSchema,
	annotations: {
		title: 'Remove Wikibase statement',
		readOnlyHint: false,
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'remove Wikibase statement',
	target: (a) => a.entityId,

	async handle(
		{ entityId, statementId, propertyId, value, all, comment },
		ctx: ToolContext,
	): Promise<CallToolResult> {
		const entity = entityId.toUpperCase();
		const hasStatementId = statementId !== undefined;
		const hasProperty = propertyId !== undefined;

		if (hasStatementId && (hasProperty || value !== undefined || all === true)) {
			return ctx.format.invalidInput(
				'statementId names one exact claim, so it cannot be combined with propertyId, value or all.',
			);
		}
		if (!hasStatementId && !hasProperty) {
			return ctx.format.invalidInput(
				'Name what to remove with statementId, or with propertyId plus value or all=true.',
			);
		}
		if (hasProperty && value !== undefined && all === true) {
			return ctx.format.invalidInput(
				'value and all=true select different sets; pass value alone, or all=true alone.',
			);
		}
		if (hasProperty && value === undefined && all !== true) {
			return ctx.format.invalidInput(
				'propertyId alone would remove every statement of the property; pass value to narrow it, or all=true to confirm the property-wide removal.',
			);
		}
		if (value !== undefined && !hasProperty) {
			return ctx.format.invalidInput('value requires propertyId.');
		}

		const property = propertyId?.toUpperCase() ?? '';
		const current = await readEntity(ctx, entity, 'info|claims');
		if (current === undefined) {
			return ctx.format.notFound(`Entity "${entity}" not found`);
		}

		let statementIds: string[];
		if (hasStatementId) {
			if (!claimExists(current, statementId)) {
				return ctx.format.notFound(`Entity "${entity}" holds no claim ${statementId}`);
			}
			statementIds = [statementId];
		} else {
			const matched = await matchStatements(ctx, current, property, value, all === true);
			if (typeof matched === 'string') {
				return ctx.format.invalidInput(matched);
			}
			if (matched.length === 0) {
				const display = value === undefined ? '' : ` with value ${displayValue(value)}`;
				return ctx.format.notFound(`Entity "${entity}" holds no ${property} statement${display}`);
			}
			statementIds = matched;
		}

		if (statementIds.length > MAX_CLAIMS_PER_CALL) {
			return ctx.format.invalidInput(
				`${statementIds.length} statements match; wbremoveclaims removes at most ${MAX_CLAIMS_PER_CALL} per edit. Narrow the call with value, or remove them in batches.`,
			);
		}

		const mwn = await ctx.mwn();
		const summary = formatEditComment(ctx, 'wikibase-remove-statement', comment);
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wbremoveclaims response shape; trusted at this boundary
		const response = (await ctx.edit.submit(mwn, {
			action: 'wbremoveclaims',
			claim: statementIds.join('|'),
			...(summary !== undefined ? { summary } : {}),
		})) as RemoveClaimsResponse | undefined;

		const lastrevid = response?.pageinfo?.lastrevid;
		if (lastrevid === undefined) {
			// Lost response: re-read the entity and report whether the claims
			// are gone instead of guessing.
			return lostRemoveStatementResult(ctx, { entity, statementIds });
		}

		return ctx.format.ok({
			entityId: entity,
			...(hasProperty ? { propertyId: property } : {}),
			removedStatementIds: statementIds,
			latestRevisionId: lastrevid,
		});
	},
};

/** Whether any claim group of the entity carries the GUID. */
function claimExists(entity: { claims?: Record<string, ClaimRecord[]> }, statementId: string) {
	return entityClaimIds(entity).has(statementId);
}

/** Every claim GUID the entity holds. */
function entityClaimIds(entity: { claims?: Record<string, ClaimRecord[]> }): Set<string> {
	const ids = new Set<string>();
	for (const claims of Object.values(entity.claims ?? {})) {
		for (const claim of claims) {
			if (claim.id !== undefined) {
				ids.add(claim.id);
			}
		}
	}
	return ids;
}

/**
 * The statement IDs selected by property + value (or the whole property with
 * all=true), or an invalid-input message when the value cannot be matched
 * against the property's datatype.
 */
async function matchStatements(
	ctx: ToolContext,
	entity: { claims?: Record<string, ClaimRecord[]> },
	property: string,
	value: string | undefined,
	all: boolean,
): Promise<string[] | string> {
	const claims = entity.claims?.[property] ?? [];
	if (all) {
		return claims.flatMap((claim) => (claim.id === undefined ? [] : [claim.id]));
	}
	if (value === undefined) {
		return [];
	}

	const datatype = await propertyDatatype(ctx, property);
	if (datatype === undefined) {
		return `Property "${property}" has no readable datatype, so its statements cannot be matched by value. Remove the exact claims by statementId instead.`;
	}
	if (!MATCHABLE_DATATYPES.has(datatype)) {
		return `Property "${property}" has datatype "${datatype}", which this tool cannot match from a value. Read the entity with statementIds=true and remove the exact claims by statementId.`;
	}
	if (datatype === 'wikibase-item' && !/^[Qq]\d+$/.test(value)) {
		return `Property "${property}" has datatype "wikibase-item", so its value must be an item ID such as Q515, not "${value}".`;
	}

	return claims.flatMap((claim) =>
		claim.id !== undefined && claimHasValue(claim, datatype, value) ? [claim.id] : [],
	);
}

/** The property's datatype, or undefined when the wiki does not report one. */
async function propertyDatatype(ctx: ToolContext, property: string): Promise<string | undefined> {
	const mwn = await ctx.mwn();
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wbgetentities response shape; trusted at this boundary
	const response = (await mwn.request({
		action: 'wbgetentities',
		ids: property,
		props: 'datatype',
		format: 'json',
		formatversion: '2',
	})) as { entities?: Record<string, PropertyResponse> } | undefined;
	const definition = response?.entities?.[property];
	return definition === undefined || definition.missing !== undefined
		? undefined
		: definition.datatype;
}

/** How the value reads in a not-found message. */
function displayValue(value: string): string {
	return /^[Qq]\d+$/.test(value) ? value.toUpperCase() : `"${value}"`;
}
