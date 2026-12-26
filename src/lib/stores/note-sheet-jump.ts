import type { NoteAnchor } from './notesStore.svelte.js';

/**
 * Sheet a Notes-pane click must switch to before the viewer can jump to the
 * note. Returns null when no switch is needed: prose notes, notes without a
 * sheet, or notes already on the active sheet.
 */
export function sheetToRevealForNote(anchor: NoteAnchor, activeSheet: string): string | null {
	if (anchor.kind === 'prose') return null;
	const sheet = anchor.sheet;
	if (!sheet || sheet === activeSheet) return null;
	return sheet;
}
