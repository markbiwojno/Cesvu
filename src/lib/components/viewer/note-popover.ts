/**
 * Data for the right-click note popover on a pin in the CSV/Excel grid: which notes to show,
 * where each one sits ("scope") and how its author/time line reads.
 */
import { describeRange, describeRows, type RangeAnchor, type RowAnchor } from '$lib/stores/note-range.js';
import type { NoteColor } from '$lib/stores/note-colors.js';

/** The slice of a note this module needs (the store's Note satisfies it). */
export interface PopoverSourceNote {
	id: string;
	anchor: { kind: string };
	author: string;
	body: string;
	createdAt: number;
	color?: NoteColor;
}

export interface PopoverNote {
	id: string;
	/** 1-based number the note has in the Notes pane. */
	num: number;
	color?: NoteColor;
	author: string;
	/** Formatted creation time. */
	when: string;
	body: string;
	/** Where the note sits, e.g. "Cell: Amount · row 12". Empty for prose notes. */
	scope: string;
}

/** Most notes listed at once (a column can carry many). */
export const MAX_POPOVER_NOTES = 10;

function capitalise(s: string): string {
	return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** One-line description of where a note is anchored. */
export function noteScope(anchor: { kind: string }): string {
	if (anchor.kind === 'cell') {
		const a = anchor as unknown as { column: string; rowIndex: number };
		return a.rowIndex === -1 ? `Column: ${a.column}` : `Cell: ${a.column} \u00b7 row ${(a.rowIndex + 1).toLocaleString()}`;
	}
	if (anchor.kind === 'range') return `Range: ${describeRange(anchor as unknown as RangeAnchor)}`;
	if (anchor.kind === 'row') return capitalise(describeRows(anchor as unknown as RowAnchor));
	return '';
}

export function formatNoteTime(ms: number): string {
	const d = new Date(ms);
	if (Number.isNaN(d.getTime())) return '';
	return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** The notes with the given ids, in Notes-pane order, capped at MAX_POPOVER_NOTES. `more` counts the rest. */
export function popoverNotes(
	notes: readonly PopoverSourceNote[],
	ids: readonly string[]
): { items: PopoverNote[]; more: number } {
	const want = new Set(ids);
	const all: PopoverNote[] = [];
	notes.forEach((n, i) => {
		if (!want.has(n.id)) return;
		all.push({
			id: n.id,
			num: i + 1,
			color: n.color,
			author: n.author,
			when: formatNoteTime(n.createdAt),
			body: n.body,
			scope: noteScope(n.anchor)
		});
	});
	return { items: all.slice(0, MAX_POPOVER_NOTES), more: Math.max(0, all.length - MAX_POPOVER_NOTES) };
}
