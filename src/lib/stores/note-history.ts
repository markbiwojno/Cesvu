/**
 * Text and colour history for notes. Pure helpers with no store or browser code, so they can be
 * unit-tested directly.
 *
 * A snapshot is the state of every note at the last export or import. When the next export runs,
 * each note whose text or colour differs from its snapshot gets one history entry holding the
 * previous text and colour. Notes with no snapshot (created since the last export) get nothing.
 */
import type { NoteHistoryEntry } from '$lib/schema.js';

export type HistoryColor = NoteHistoryEntry['color'];

/** The part of a note that history tracks. Notes and persisted annotations both fit this shape. */
export interface HistoryTrackable {
	id: string;
	body: string;
	color?: 'green' | 'red';
	hidden?: boolean;
	history?: NoteHistoryEntry[];
}

/** The text and colour a note had at the last export or import, keyed by note id. */
export type NoteSnapshot = Map<string, { body: string; color: HistoryColor; hidden: boolean }>;

/** Capture the current text and colour of every note. */
export function snapshotOf(notes: readonly HistoryTrackable[]): NoteSnapshot {
	return new Map(notes.map((n) => [n.id, { body: n.body, color: n.color ?? 'yellow', hidden: n.hidden === true }] as const));
}

/**
 * Append one history entry to each note whose text or colour differs from its snapshot. The entry
 * holds the previous text and colour, and the editor name. Notes without a snapshot (created since
 * the last export or import) and unchanged notes are returned as-is.
 */
export function appendHistory<T extends HistoryTrackable>(
	notes: readonly T[],
	snapshot: NoteSnapshot,
	editor: string
): T[] {
	return notes.map((n) => {
		const before = snapshot.get(n.id);
		if (!before) return n;
		const color = n.color ?? 'yellow';
		const hidden = n.hidden === true;
		if (before.body === n.body && before.color === color && before.hidden === hidden) return n;
		const entry: NoteHistoryEntry = {
			editor,
			body: before.body,
			color: before.color,
			...(before.hidden ? { hidden: true } : {})
		};
		return { ...n, history: [...(n.history ?? []), entry] };
	});
}

/** One row of the History list: what the note said before this change, and whether its colour changed too. */
export interface HistoryRow {
	editor: string;
	body: string;
	color: HistoryColor;
	colorChanged: boolean;
	hidden: boolean;
	hiddenChanged: boolean;
}

/**
 * Turn stored history into display rows, oldest first. Each entry's "after" state is the entry
 * that follows it, or the note's current state for the last one. A colour change is shown only
 * when the colour actually differed across that step.
 */
export function historyRows(
	history: readonly NoteHistoryEntry[],
	current: { body: string; color?: 'green' | 'red'; hidden?: boolean }
): HistoryRow[] {
	const currentColor = current.color ?? 'yellow';
	const currentHidden = current.hidden === true;
	return history.map((entry, i) => {
		const after = history[i + 1]?.color ?? currentColor;
		const afterHidden = i + 1 < history.length ? history[i + 1].hidden === true : currentHidden;
		const wasHidden = entry.hidden === true;
		return {
			editor: entry.editor,
			body: entry.body,
			color: entry.color,
			colorChanged: entry.color !== after,
			hidden: wasHidden,
			hiddenChanged: wasHidden !== afterHidden
		};
	});
}
