/**
 * Search over the Notes pane. Only unresolved, non-hidden notes are searched, and only their body text.
 * Replies count as notes, so a reply that contains the phrase is a result too. Results keep the
 * stored (creation) order; the pane's header sort does not apply to the dropdown.
 */
import type { Note } from '$lib/stores/notesStore.svelte.js';

/** Characters of context shown on each side of the first match in a result. */
const SNIPPET_CONTEXT = 40;

/** Unresolved notes whose body contains the phrase (case-insensitive). Blank phrase → no results. */
export function searchUnresolvedNotes(notes: readonly Note[], phrase: string): Note[] {
	const needle = phrase.trim().toLowerCase();
	if (!needle) return [];
	return notes.filter((n) => !n.resolved && !n.hidden && n.body.toLowerCase().includes(needle));
}

/**
 * A one-line excerpt of the body around the first match, with an ellipsis where text was cut.
 * Whitespace (including line breaks) collapses to single spaces. With no match, returns the start.
 */
export function matchSnippet(body: string, phrase: string): string {
	const needle = phrase.trim().toLowerCase();
	const hit = needle ? body.toLowerCase().indexOf(needle) : -1;
	if (hit < 0) {
		return body.replace(/\s+/g, ' ').trim().slice(0, SNIPPET_CONTEXT * 2);
	}
	const start = Math.max(0, hit - SNIPPET_CONTEXT);
	const end = Math.min(body.length, hit + needle.length + SNIPPET_CONTEXT);
	const core = body.slice(start, end).replace(/\s+/g, ' ').trim();
	return (start > 0 ? '…' : '') + core + (end < body.length ? '…' : '');
}
