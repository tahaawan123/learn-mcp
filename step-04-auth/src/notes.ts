import { env } from "cloudflare:workers";
import { z } from "zod";
import type { TenantContext } from "./tenant.ts";

export const NoteCategorySchema = z.enum(["customer", "order", "follow_up", "general"]);
export type NoteCategory = z.infer<typeof NoteCategorySchema>;

export const NoteSortSchema = z.enum(["newest", "oldest", "title"]);
export type NoteSort = z.infer<typeof NoteSortSchema>;

export const NoteSummarySchema = z.object({
	id: z.string(),
	title: z.string(),
	category: NoteCategorySchema,
	account: z.string().optional(),
	tags: z.array(z.string()).optional(),
	createdAt: z.string(),
	updatedAt: z.string(),
});
export type NoteSummary = z.infer<typeof NoteSummarySchema>;

export const NoteSchema = NoteSummarySchema.extend({
	body: z.string(),
});
export type Note = z.infer<typeof NoteSchema>;

export type NoteScope = Pick<TenantContext, "orgId" | "userId">;

function userNotesPrefix(scope: NoteScope): string {
	return `org:${scope.orgId}:user:${scope.userId}:note:`;
}

function noteKey(scope: NoteScope, id: string): string {
	return `${userNotesPrefix(scope)}${id}`;
}

function createNoteId(): string {
	return `note_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

export function toNoteSummary(note: Note): NoteSummary {
	return {
		id: note.id,
		title: note.title,
		category: note.category,
		...(note.account !== undefined && { account: note.account }),
		...(note.tags !== undefined && note.tags.length > 0 && { tags: note.tags }),
		createdAt: note.createdAt,
		updatedAt: note.updatedAt,
	};
}

export async function createNote(
	scope: NoteScope,
	input: {
		title: string;
		body: string;
		category: NoteCategory;
		account?: string;
		tags?: string[];
	},
): Promise<Note> {
	const now = new Date().toISOString();
	const normalizedTags = input.tags
		?.map((tag) => tag.trim().toLowerCase())
		.filter((tag) => tag.length > 0);

	const note: Note = {
		id: createNoteId(),
		title: input.title,
		body: input.body,
		category: input.category,
		...(input.account !== undefined && { account: input.account }),
		...(normalizedTags !== undefined && normalizedTags.length > 0 && { tags: normalizedTags }),
		createdAt: now,
		updatedAt: now,
	};

	await env.NOTES.put(noteKey(scope, note.id), JSON.stringify(note), {
		metadata: toNoteSummary(note),
	});

	return note;
}

export async function getNote(scope: NoteScope, id: string): Promise<Note | null> {
	const raw = await env.NOTES.get(noteKey(scope, id), "json");
	if (raw === null) {
		return null;
	}
	const parsed = NoteSchema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

export async function deleteNote(scope: NoteScope, id: string): Promise<NoteSummary | null> {
	const existing = await getNote(scope, id);
	if (existing === null) {
		return null;
	}
	await env.NOTES.delete(noteKey(scope, id));
	return toNoteSummary(existing);
}

export async function listNotes(
	scope: NoteScope,
	options: {
		category?: NoteCategory;
		tag?: string;
		sort: NoteSort;
		limit: number;
		cursor?: string;
	},
): Promise<{
	notes: NoteSummary[];
	totalMatching: number;
	hasMore: boolean;
	nextCursor?: string;
}> {
	const prefix = userNotesPrefix(scope);
	const summaries: NoteSummary[] = [];
	let kvCursor: string | undefined;

	do {
		const page = await env.NOTES.list<NoteSummary>({
			prefix,
			limit: 1000,
			...(kvCursor !== undefined && { cursor: kvCursor }),
		});

		for (const key of page.keys) {
			const parsedMeta = NoteSummarySchema.safeParse(key.metadata);
			if (parsedMeta.success) {
				summaries.push(parsedMeta.data);
				continue;
			}
			const fallbackNote = await env.NOTES.get(key.name, "json");
			const parsedNote = NoteSchema.safeParse(fallbackNote);
			if (parsedNote.success) {
				summaries.push(toNoteSummary(parsedNote.data));
			}
		}

		kvCursor = page.list_complete ? undefined : page.cursor;
	} while (kvCursor !== undefined);

	const normalizedTag = options.tag?.trim().toLowerCase();

	const filtered = summaries.filter((note) => {
		if (options.category && note.category !== options.category) {
			return false;
		}
		if (normalizedTag) {
			const hasTag = note.tags?.includes(normalizedTag) ?? false;
			if (!hasTag) {
				return false;
			}
		}
		return true;
	});

	filtered.sort((a, b) => {
		if (options.sort === "oldest") {
			return a.updatedAt.localeCompare(b.updatedAt);
		}
		if (options.sort === "title") {
			return a.title.localeCompare(b.title);
		}
		return b.updatedAt.localeCompare(a.updatedAt);
	});

	const offset = options.cursor ? Number.parseInt(options.cursor, 10) : 0;
	const safeOffset = Number.isFinite(offset) && offset >= 0 ? offset : 0;
	const slice = filtered.slice(safeOffset, safeOffset + options.limit);
	const nextOffset = safeOffset + slice.length;
	const hasMore = nextOffset < filtered.length;

	return {
		notes: slice,
		totalMatching: filtered.length,
		hasMore,
		...(hasMore && { nextCursor: String(nextOffset) }),
	};
}
