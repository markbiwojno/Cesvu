/**
 * Edit mode rules for note text. Pure helpers with no store or browser code, so they can be
 * unit-tested directly.
 *
 *   - annotate (default): only notes under the current display name can have their text changed.
 *   - edit: the text of any unlocked note can be changed. The author is never changed.
 *
 * Resolved and hidden notes are locked in both modes. Permanent delete stays with the author in
 * both modes. Colour, hide and restore are open to any name. Names are typed, so the author check is a
 * convention for a shared group, not protection against someone typing another name.
 */
import { sameAuthor } from '$lib/stores/note-replies.js';

export type EditMode = 'annotate' | 'edit';

/** Unknown or missing values fall back to annotate, the safe default. */
export function parseEditMode(value: unknown): EditMode {
	return value === 'edit' ? 'edit' : 'annotate';
}

/** True when a note's text may be changed right now. */
export function canEditBody(input: {
	mode: EditMode;
	currentName: string;
	author: string;
	locked: boolean;
}): boolean {
	if (input.locked) return false;
	return input.mode === 'edit' || sameAuthor(input.currentName, input.author);
}
