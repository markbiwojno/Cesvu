/**
 * Display order for the Notes pane. The stored notes stay in creation order
 * (their numbers match the pins on the document); this only changes how the
 * bubbles are listed.
 */
import type { Note } from '$lib/stores/notesStore.svelte.js';
import type { SwatchColor } from '$lib/stores/note-colors.js';

export const NOTE_SORTS = ['oldest', 'newest', 'author', 'color'] as const;
export type NoteSort = (typeof NOTE_SORTS)[number];
export const DEFAULT_NOTE_SORT: NoteSort = 'oldest';

export const NOTE_SORT_LABELS: Record<NoteSort, string> = {
	oldest: 'Oldest first',
	newest: 'Newest first',
	author: 'Author (A-Z)',
	color: 'Color'
};

/** Colour priority for the Color sort: yellow (no stored colour), then green, then red. */
export const COLOR_PRIORITY: readonly SwatchColor[] = ['yellow', 'green', 'red'];

/** Narrow an untrusted value (e.g. from localStorage) to a NoteSort. */
export function parseNoteSort(v: unknown): NoteSort {
	return (NOTE_SORTS as readonly unknown[]).includes(v) ? (v as NoteSort) : DEFAULT_NOTE_SORT;
}

/** Newest first; same-millisecond ties fall back to id (descending) so the order is stable. */
function byNewest(a: Note, b: Note): number {
	if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
	return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function byOldest(a: Note, b: Note): number {
	return -byNewest(a, b);
}

/** Notetaker A-Z (case-insensitive), newest first within the same author. */
function byAuthor(a: Note, b: Note): number {
	return (
		a.author.trim().localeCompare(b.author.trim(), undefined, { sensitivity: 'base' }) ||
		byNewest(a, b)
	);
}

/** Palette order, newest first within the same colour. */
function byColor(a: Note, b: Note): number {
	const rank = COLOR_PRIORITY.indexOf(a.color ?? 'yellow') - COLOR_PRIORITY.indexOf(b.color ?? 'yellow');
	return rank || byNewest(a, b);
}

const COMPARATORS: Record<NoteSort, (a: Note, b: Note) => number> = {
	newest: byNewest,
	oldest: byOldest,
	author: byAuthor,
	color: byColor
};

/** A sorted copy of `notes`; the input array is not changed. */
export function sortNotes(notes: readonly Note[], sort: NoteSort): Note[] {
	return [...notes].sort(COMPARATORS[sort]);
}
