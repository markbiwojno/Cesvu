/**
 * Which notes the Notes pane lists. Pure helpers with no store or browser code, so they can be
 * unit-tested directly.
 *
 *   - default:    unresolved and resolved notes together. Hidden notes never appear here.
 *   - unresolved: open notes only.
 *   - resolved:   resolved notes only.
 *   - hidden:     hidden notes only (including hidden replies).
 */
import type { Note } from '$lib/stores/notesStore.svelte.js';

export const NOTE_VIEWS = ['default', 'unresolved', 'resolved', 'hidden'] as const;

export type NoteView = (typeof NOTE_VIEWS)[number];

export const NOTE_VIEW_LABELS: Record<NoteView, string> = {
	default: 'Unresolved & Resolved',
	unresolved: 'Unresolved',
	resolved: 'Resolved',
	hidden: 'Hidden'
};

/** The notes that belong to `view`. Each note falls into exactly one view except `default`, which covers two. */
export function notesInView(notes: readonly Note[], view: NoteView): Note[] {
	switch (view) {
		case 'default':
			return notes.filter((n) => !n.hidden);
		case 'unresolved':
			return notes.filter((n) => !n.hidden && !n.resolved);
		case 'resolved':
			return notes.filter((n) => !n.hidden && n.resolved === true);
		case 'hidden':
			return notes.filter((n) => n.hidden === true);
	}
}

/** Parse a stored or unknown value back to a view. Anything unrecognised falls back to `default`. */
export function parseNoteView(value: unknown): NoteView {
	return (NOTE_VIEWS as readonly unknown[]).includes(value) ? (value as NoteView) : 'default';
}
