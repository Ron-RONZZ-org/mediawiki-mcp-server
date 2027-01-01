import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { Tool } from '../../../runtime/tool.ts';
import type { ToolContext } from '../../../runtime/context.ts';
import { ITEM_ID, argString } from '../../../wikis/extensions/libresciencetools/fieldValues.ts';
import {
	buildAddToolJsonSchema,
	ensureContract,
	prepareContractFields,
	validateCreateFields,
} from '../../../wikis/extensions/libresciencetools/fieldContract.ts';
import { UploadValidationError } from '../../../wikis/uploadDirs.ts';
import { fetchLabels, resolveLanguage } from '../wikibase/wikibaseApi.ts';
import {
	type SourceLinkSnippets,
	collisionHitOf,
	collisionHitResult,
	duplicateHitOf,
	duplicateHitResult,
	unresolvedWriteResult,
} from '../../../wikis/extensions/libresciencetools/addFlowOutcome.ts';

interface AccessFileInput {
	filepath?: string;
	internal?: boolean;
	license?: string;
	language?: string;
	description?: string;
}

// The class's fields are NOT declared here: the tool's JSON Schema is built
// from the wiki's live field contract (action=libresciencetools-contract), so a field
// or class added on the wiki appears without an MCP release. Only the static
// control arguments live in the zod core shape below.

const inputSchema = {
	classKey: z
		.string()
		.min(1)
		.describe(
			'The kind of work, matching the Special:AddSource class picker (book, scholarly-article, website, webpage, song, film, video, youtube-channel, youtube-video, book-excerpt, and the Zotero/CSL-aligned classes: newspaper/magazine article, conference paper, report, document, thesis, manuscript, patent, legal case, legislation, bill, treaty, interview, map, presentation, dataset, text, legal provision). Child classes (webpage, youtube-video, book-excerpt, legal-provision) require their parent class item via parent.',
		),
	authorNames: z
		.string()
		.max(2000)
		.optional()
		.describe(
			'Paste the full author list as one string (the Special:AddSource "Author(s)" panel). The wiki parses it, resolves every name against local Person/collective items, and returns the batch result when authorDecisions is omitted. Commas only: Given Family, Given Family. Family-first lists: Family, Given; Family, Given. Prefix a collective with ORG: (e.g. ORG:Wikimedia Foundation; the name runs to the next comma/semicolon, so use semicolons when the organisation name contains a comma). Every name must be confirmed explicitly — an exact label match is never auto-accepted.',
		),
	authorNameFormat: z
		.enum(['auto', 'comma', 'semicolon', 'single'])
		.optional()
		.describe(
			'How to parse authorNames. Default auto (semicolons if present, else commas, else "and"/"&").',
		),
	authorDecisions: z
		.array(
			z.object({
				index: z.number().int().min(0).describe('The zero-based authorNames row index.'),
				action: z
					.enum(['reuse', 'create', 'update', 'skip'])
					.describe(
						'reuse an existing Person (qid), create a new Person (person details), update an existing Person (qid + person details), or skip the name.',
					),
				qid: z.string().regex(ITEM_ID, 'An item ID, such as Q42').optional(),
				person: z
					.record(z.string(), z.unknown())
					.optional()
					.describe(
						'Person fields for create/update: givenName, familyName, description, dateOfBirth, dateOfDeath, orcid, viafId, isni, wikidataId, openalexAuthorId, officialWebsite. On update a blank/absent field keeps the existing value.',
					),
			}),
		)
		.optional()
		.describe(
			'Explicit per-name decisions. When omitted, the call returns the batch resolution with authorConfirmationRequired=1 and writes NOTHING; call the tool again with decisions to create/reuse the Persons and the Source in one write.',
		),
	authorDetails: z
		.record(z.string(), z.record(z.string(), z.unknown()))
		.optional()
		.describe(
			'Person fields keyed by author index (as a string) or original name; merged into the matching authorDecisions entry. Useful for supplying details once without repeating them inside every decision.',
		),
	authorUpdateExisting: z
		.boolean()
		.optional()
		.describe(
			'When true, the person details supplied for an existing (reuse) author update that Person as well, in the same call.',
		),
	editorNames: z
		.string()
		.max(2000)
		.optional()
		.describe(
			'Paste the full editor list as one string (the Special:AddSource "Editor(s)" panel; book and book-excerpt only). The wiki parses it, resolves every name against local Person/collective items, and returns the batch result when editorDecisions is omitted. Same syntax as authorNames (commas, family-first semicolons, ORG: prefix for a collective). Every name must be confirmed explicitly.',
		),
	editorNameFormat: z
		.enum(['auto', 'comma', 'semicolon', 'single'])
		.optional()
		.describe('How to parse editorNames. Default auto.'),
	editorDecisions: z
		.array(
			z.object({
				index: z.number().int().min(0).describe('The zero-based editorNames row index.'),
				action: z
					.enum(['reuse', 'create', 'update', 'skip'])
					.describe(
						'reuse an existing Person (qid), create a new Person (person details), update an existing Person (qid + person details), or skip the name.',
					),
				qid: z.string().regex(ITEM_ID, 'An item ID, such as Q42').optional(),
				person: z
					.record(z.string(), z.unknown())
					.optional()
					.describe(
						'Person fields for create/update: givenName, familyName, description, dateOfBirth, dateOfDeath, orcid, viafId, isni, wikidataId, openalexAuthorId, officialWebsite. On update a blank/absent field keeps the existing value.',
					),
			}),
		)
		.optional()
		.describe(
			'Explicit per-name editor decisions. When omitted, the call returns the batch resolution with editorConfirmationRequired=1 and writes NOTHING; call the tool again with decisions to create/reuse the Persons and the Source in one write.',
		),
	editorDetails: z
		.record(z.string(), z.record(z.string(), z.unknown()))
		.optional()
		.describe(
			'Person fields keyed by editor index (as a string) or original name; merged into the matching editorDecisions entry.',
		),
	editorUpdateExisting: z
		.boolean()
		.optional()
		.describe(
			'When true, the person details supplied for an existing (reuse) editor update that Person as well, in the same call.',
		),
	qid: z
		.string()
		.regex(ITEM_ID, 'An item ID, such as Q96')
		.optional()
		.describe(
			'Set to update an existing source item instead of creating one. Statements on the fields you provide are replaced, blank fields keep the existing statements, and the class is never changed.',
		),
	confirmDuplicate: z
		.boolean()
		.optional()
		.describe(
			"Set true to create the item anyway when the wiki's duplication guard flags an existing item (the same authority id or URL, or a highly similar class-filtered label) as a duplicate of the record. The create is otherwise refused and the existing item returned instead. Forces the create; can produce a second item for the same work.",
		),
	collisionAction: z
		.enum(['reuse', 'delete', 'duplicate'])
		.optional()
		.describe(
			'Resolve an exact-label collision (an item with this label already exists and its sitelink points at another page). reuse applies this record to the existing item and moves its sitelink to the new page; delete deletes the existing item first (needs the delete right); duplicate creates a new item with a " (2)", " (3)", … suffix before the class suffix.',
		),
	comment: z.string().optional().describe('Edit summary, appended to the generated one.'),
} as const;

const CONTROL_FIELDS = [
	'classKey',
	'authorNames',
	'authorNameFormat',
	'authorDecisions',
	'authorDetails',
	'authorUpdateExisting',
	'editorNames',
	'editorNameFormat',
	'editorDecisions',
	'editorDetails',
	'editorUpdateExisting',
	'qid',
	'confirmDuplicate',
	'collisionAction',
	'comment',
] as const;

export const sourceAdd: Tool<typeof inputSchema> = {
	name: 'source-add',
	description:
		"Creates or updates a citable work item on a wiki with the LibreScienceTools extension, mirroring the Special:AddSource flow, and returns the item ID and latest revision. Requires the edit right. The item is classified under the classKey's class and carries the class's fields as statements — authors as attributed to statements (item IDs), publisher and journal as item values, year on the date property at year precision, duration as whole seconds.\n\nThe item is created by the wiki's own AddSource service (action=addsource), so validation, statement building and the classic Source: page + sitelink are identical to the form. `abstract` is a monolingual-text STATEMENT, one claim per language (scholarly-article, conference-paper and book-excerpt): pass a string (stored in the source language, else labelLanguage) or an array of {language, text} rows; the Source: page renders it through the abstract parser function. `bookSummary` (book) is still page prose — the `== Summary ==` section of the created Source: page (the form's systematic content step). a class that does not expose a field rejects it, and the child classes require a parent of the right class. A book-excerpt with blank year or authors copies them from the parent book. A create that matches an existing item (the same authority id or URL, or a highly similar class-filtered label) is refused by the wiki's duplication guard, which returns the existing item instead of creating — cite or update that item, or set confirmDuplicate to force the create. A create whose label exactly matches an item whose sitelink points at another page returns a collision instead: choose collisionAction=reuse|delete|duplicate. When the wiki's response is lost and no item comes back, the tool checks whether an item with the submitted title exists and reports the outcome before you retry.\n\nAuthor names: pass authorNames (a pasted author list) without authorDecisions and the tool returns the batch resolution (parsed names + every local Person candidate) with authorConfirmationRequired=1 and writes NOTHING. Confirm each name and call the tool again with authorDecisions (and optional authorDetails) to create/reuse/update the Person items and the Source in one write. A match is never auto-accepted — common names such as John Smith are ambiguous. authorDetails supplies Person fields keyed by index or original name; authorUpdateExisting=true also updates the details of reused Persons. A group-of-humans author whose label is a person-name list is rejected unless it is declared explicitly as a collective with ORG:.\n\nEditor names: the same batch flow with editorNames / editorDecisions / editorDetails / editorUpdateExisting (a second person panel writing the `editors` field of book and book-excerpt); use source-resolve-person to get the candidates.\n\nAccess file: pass accessFile (filepath + internal/license) and the tool attaches ONE file as the source access file. The bytes are uploaded through the wiki's action=accessupload (the file is named from the source label, the File: page text and the internal-use marker are written server-side), then the access-file item and the has access file statement are attached in a follow-up call. Internal use is the default and records \"All rights reserved\"; a public file requires a licence Q-id. The attach is idempotent (alreadyLinked) and never touches the other access entries; if the upload succeeds but the attach fails the result is marked partial with the File: title — report it, do not retry blindly. Get filepath from list_chat_files for a user-supplied attachment.\n\nSet qid to update an existing item instead: statements on the fields you provide are replaced, blank fields keep the existing statements, and the class is never changed. For the field table, property IDs and a ready-to-submit example, call entity-describe-type first. Cite the created item on pages with {{#cite:Qxx}} (see the wiki's Help:Contributing/citations).\n\nEvery outcome (create, update, duplicate refusal, collision) carries a `links` block of ready-to-paste wikitext: `mention` ([[Source:<page title>|name-author]] — the author-year marker a source named in prose must use; static author-year text is a style-guide violation, LW8), `mentionPlain` ([[Source:<page title>]]), `authorYear` (the caption the mention renders today; absent when the item has no author or year, so the mention falls back to the italic title), `cite` (<ref>{{#cite:Qxx}}</ref> — a claim still needs this after it), `pageUrl` (canonical URL of the Source: page) and `itemUrl`. `pageTitle` is returned on create and update. For a person or collective named in prose, create the item and link [[Person:<label>]] or [[Collective:<label>]] instead of static text.",
	inputSchema,
	jsonSchema: () =>
		buildAddToolJsonSchema('citation-source', inputSchema, { kindField: 'classKey' }),
	annotations: {
		title: 'Add citation source',
		readOnlyHint: false,
		destructiveHint: true,
		idempotentHint: false,
		openWorldHint: true,
	},
	failureVerb: 'add citation source',
	target: (a) => a.qid ?? argString(a, 'title') ?? a.classKey,

	async handle(args, ctx: ToolContext): Promise<CallToolResult> {
		const mwn = await ctx.mwn();
		const resolvedContract = await ensureContract(ctx);
		if (!resolvedContract.ok) {
			return ctx.format.error('upstream_failure', resolvedContract.message);
		}
		const { entry } = resolvedContract;
		const record = args as unknown as Record<string, unknown>;
		const classKey = typeof record.classKey === 'string' ? record.classKey : '';
		const title = argString(args, 'title');

		if (args.qid === undefined) {
			const missing = validateCreateFields(entry, 'citation-source', classKey, record);
			if (missing !== undefined) {
				return ctx.format.invalidInput(missing);
			}
		}

		// Contract fields are forwarded verbatim (the wiki validates). The
		// contract's upload-access-file hook stashes the accessFile object for
		// the upload pipeline below instead of serialising it as a param.
		const prepared = await prepareContractFields(ctx, entry, 'citation-source', record, {
			controlFields: CONTROL_FIELDS,
		});
		if (!prepared.ok) {
			return ctx.format.invalidInput(prepared.message);
		}
		const uploadedField = prepared.prepared.upload;
		// The optional access file: validate the request before any write, so a
		// bad path or a public file without a licence never creates a source.
		const accessFile =
			uploadedField === undefined ? undefined : (uploadedField.value as AccessFileInput);
		const accessFilePath = accessFile?.filepath;
		let resolvedPath: string | undefined;
		if (accessFile !== undefined) {
			if (accessFile.internal === false && accessFile.license === undefined) {
				return ctx.format.invalidInput(
					'a public access file needs a license item id (set internal: true for an internal-use copy).',
				);
			}
			if (accessFilePath === undefined || accessFilePath === '') {
				return ctx.format.invalidInput('accessFile needs a filepath.');
			}
			try {
				resolvedPath = await ctx.uploadDirs.resolve(accessFilePath);
			} catch (error) {
				if (error instanceof UploadValidationError) {
					return ctx.format.invalidInput(`Failed to add the access file: ${error.message}`);
				}
				throw error;
			}
		}

		// The wiki's action=addsource module is the single implementation of
		// the flow: field exposure, validation, statement building, the
		// classic Source: page and the sitelink all live there. This tool
		// only marshals the arguments and renders the result.
		const params: Record<string, string> = {
			action: 'addsource',
			class: classKey,
			...prepared.prepared.params,
		};
		if (args.qid !== undefined) {
			params.qid = args.qid.toUpperCase();
		}
		if (args.confirmDuplicate === true) {
			params.confirmDuplicate = '1';
		}
		if (args.collisionAction !== undefined) {
			params.collisionAction = args.collisionAction;
		}
		if (args.comment !== undefined && args.comment !== '') {
			params.summary = args.comment;
		}

		// The person-panel arguments are control fields (not contract
		// fields), so prepareContractFields excludes them: forward them here
		// or the batch author/editor resolution never reaches the wiki.
		for (const prefix of ['author', 'editor'] as const) {
			const names = prefix === 'author' ? args.authorNames : args.editorNames;
			if (names === undefined || names === '') {
				continue;
			}
			params[`${prefix}Names`] = names;
			const format = prefix === 'author' ? args.authorNameFormat : args.editorNameFormat;
			if (format !== undefined) {
				params[`${prefix}NameFormat`] = format;
			}
			const decisions = prefix === 'author' ? args.authorDecisions : args.editorDecisions;
			if (decisions !== undefined) {
				params[`${prefix}Decisions`] = JSON.stringify(decisions);
			}
			const details = prefix === 'author' ? args.authorDetails : args.editorDetails;
			if (details !== undefined) {
				params[`${prefix}Details`] = JSON.stringify(details);
			}
			const updateExisting =
				prefix === 'author' ? args.authorUpdateExisting : args.editorUpdateExisting;
			if (updateExisting === true) {
				params[`${prefix}UpdateExisting`] = '1';
			}
		}

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- action=addsource response shape; trusted at this boundary
		const response = (await ctx.edit.submit(mwn, params)) as {
			source?: {
				entityId?: string;
				entityType?: string;
				latestRevisionId?: number;
				created?: boolean | string;
				updated?: boolean | string;
				pageTitle?: string;
				label?: string;
				duplicate?: boolean | string;
				duplicateOf?: string;
				duplicateLabel?: string;
				match?: string;
				collision?: boolean | string;
				collisionOf?: string;
				collisionLabel?: string;
				currentSitelink?: string | null;
				targetTitle?: string | null;
				authorConfirmationRequired?: boolean | string;
				authorResolution?: unknown;
				authorWarnings?: unknown[];
				editorConfirmationRequired?: boolean | string;
				editorResolution?: unknown;
				editorWarnings?: unknown[];
				editors?: {
					ids?: string[];
					created?: string[];
					reused?: string[];
					updated?: string[];
					warnings?: string[];
				};
				links?: SourceLinkSnippets;
				authors?: {
					ids?: string[];
					created?: string[];
					reused?: string[];
					updated?: string[];
					warnings?: string[];
				};
			};
		};

		const source = response?.source;
		if (source?.entityId === undefined) {
			// Author-name resolution without decisions: the wiki returns the
			// batch result and writes nothing. The caller confirms and calls
			// again with authorDecisions.
			if (
				source?.authorConfirmationRequired === true ||
				source?.authorConfirmationRequired === '1'
			) {
				return ctx.format.ok({
					authorConfirmationRequired: true,
					authorResolution: source.authorResolution,
					authorWarnings: source.authorWarnings,
				});
			}
			if (
				source?.editorConfirmationRequired === true ||
				source?.editorConfirmationRequired === '1'
			) {
				return ctx.format.ok({
					editorConfirmationRequired: true,
					editorResolution: source.editorResolution,
					editorWarnings: source.editorWarnings,
				});
			}
			// The wiki answered without creating: a duplication-guard refusal
			// names the existing item; anything else is a lost response whose
			// outcome is checked before the caller is told to retry.
			const duplicate = duplicateHitOf(source);
			if (duplicate !== undefined) {
				return duplicateHitResult(ctx, duplicate);
			}
			const collision = collisionHitOf(source);
			if (collision !== undefined) {
				return collisionHitResult(ctx, collision);
			}
			return unresolvedWriteResult(ctx, {
				noun: 'citation source',
				mode: args.qid === undefined ? 'create' : 'update',
				label: title,
				qid: args.qid?.toUpperCase(),
			});
		}
		const result: Record<string, unknown> = {
			entityId: source.entityId,
			entityType: source.entityType,
			latestRevisionId: source.latestRevisionId,
			...(source.created === true || source.created === '1' ? { created: true } : {}),
			...(source.updated === true || source.updated === '1' ? { updated: true } : {}),
			...(typeof source.pageTitle === 'string' ? { pageTitle: source.pageTitle } : {}),
			...(source.authors !== undefined ? { authors: source.authors } : {}),
			...(source.editors !== undefined ? { editors: source.editors } : {}),
			...(source.links !== undefined ? { links: source.links } : {}),
		};
		if (accessFile === undefined) {
			return ctx.format.ok(result);
		}

		// The wiki names the File: page from the SOURCE label (never the
		// attachment's own name), so read it from the result; an older wiki
		// without the label falls back to the submitted title, then to the
		// stored term.
		let label = typeof source.label === 'string' ? source.label : '';
		if (label === '') {
			label = title ?? '';
		}
		if (label === '') {
			try {
				const language = await resolveLanguage(ctx);
				label = (await fetchLabels(mwn, [source.entityId], language)).get(source.entityId) ?? '';
			} catch {
				// Non-fatal: the partial result below tells the caller to attach
				// the file through the form instead.
				label = '';
			}
		}
		if (label === '') {
			return ctx.format.ok({
				...result,
				partial: true,
				note: 'The source was written, but its label could not be read to name the access file. Upload it through Special:UpdateSource.',
			});
		}

		let uploaded: { fileTitle: string; fileUrl: string };
		try {
			uploaded = await ctx.edit.submitAccessUpload(
				mwn,
				resolvedPath ?? '',
				label,
				accessFile.description ?? '',
				accessFile.internal !== false,
			);
		} catch (error) {
			return ctx.format.ok({
				...result,
				partial: true,
				note: `The source was written, but the access file upload failed: ${
					error instanceof Error ? error.message : String(error)
				}. Upload it through Special:UpdateSource.`,
			});
		}

		try {
			const attachResponse = (await ctx.edit.submit(mwn, {
				action: 'addsource',
				class: classKey,
				qid: source.entityId,
				accessFile: JSON.stringify({
					fileTitle: uploaded.fileTitle,
					internal: accessFile.internal !== false,
					...(accessFile.license !== undefined ? { license: accessFile.license } : {}),
					...(accessFile.language !== undefined ? { language: accessFile.language } : {}),
				}),
				...(args.comment !== undefined && args.comment !== '' ? { summary: args.comment } : {}),
			})) as {
				source?: {
					accessFile?: {
						fileId?: string;
						fileTitle?: string;
						public?: string | boolean;
						alreadyLinked?: string | boolean;
					};
				};
			};
			const attached = attachResponse.source?.accessFile ?? {};
			return ctx.format.ok({
				...result,
				accessFile: {
					fileTitle: uploaded.fileTitle,
					fileUrl: uploaded.fileUrl,
					...(attached.fileId !== undefined ? { fileId: attached.fileId } : {}),
					// MediaWiki flags: present with '1' means true (a bare
					// PHP boolean serialises to '').
					public: attached.public === '1' || attached.public === true,
					alreadyLinked: attached.alreadyLinked === '1' || attached.alreadyLinked === true,
				},
			});
		} catch (error) {
			return ctx.format.ok({
				...result,
				accessFile: { fileTitle: uploaded.fileTitle, fileUrl: uploaded.fileUrl },
				partial: true,
				note: `The file was uploaded but its access-file statement was not written: ${
					error instanceof Error ? error.message : String(error)
				}. Link it through Special:UpdateSource/${source.entityId}.`,
			});
		}
	},
};
