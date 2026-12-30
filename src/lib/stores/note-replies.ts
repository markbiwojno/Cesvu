/**
 * Reply threads for the Notes pane. A reply is an ordinary note whose `replyTo` holds its
 * parent's id. A reply can itself be replied to, so threads nest to any depth.
 *
 * Pure helpers with no store or browser code, so they can be unit-tested directly.
 */
import type { Note } from '$lib/stores/notesStore.svelte.js';
import { sortNotes } from '$lib/stores/note-sort.js';

/**
 * Re-order an already-sorted list so each reply sits directly after its parent.
 * Top-level notes keep the order they came in; replies under one parent stay oldest first.
 * A note whose parent is missing, or is itself a reply, is treated as top-level.
 */
export function threadOrder(sorted: readonly Note[]): Note[] {
	const ids = new Set(sorted.map((n) => n.id));
	const childrenOf = new Map<string, Note[]>();
	const roots: Note[] = [];
	for (const n of sorted) {
		if (n.replyTo && ids.has(n.replyTo)) {
			const list = childrenOf.get(n.replyTo) ?? [];
			list.push(n);
			childrenOf.set(n.replyTo, list);
		} else {
			roots.push(n);
		}
	}

	const out: Note[] = [];
	const visit = (n: Note) => {
		out.push(n);
		for (const child of sortNotes(childrenOf.get(n.id) ?? [], 'oldest')) visit(child);
	};
	for (const root of roots) visit(root);
	return out;
}

/** True when two author names are the same person's name (case and surrounding spaces ignored). */
export function sameAuthor(a: string, b: string): boolean {
	const x = a.trim().toLowerCase();
	return x !== '' && x === b.trim().toLowerCase();
}

/**
 * Pane number for each top-level note (1, 2, 3... in the order given). Replies get no number,
 * so they're absent from the map.
 */
export function topLevelNumbers(notes: readonly Pick<Note, 'id' | 'replyTo'>[]): Map<string, number> {
	const out = new Map<string, number>();
	let next = 1;
	for (const n of notes) {
		if (!n.replyTo) out.set(n.id, next++);
	}
	return out;
}

/** Inline style for a reply's pin: the note's pin colour, darkened so replies read as subordinate. */
export function replyPinStyle(pinStyleText: string): string {
	return `${pinStyleText}filter: brightness(0.72);`;
}

/** The notes left after deleting `id`: the note itself and any replies to it. */
export function removeThread(notes: readonly Note[], id: string): Note[] {
	const doomed = new Set<string>([id]);
	let grew = true;
	while (grew) {
		grew = false;
		for (const n of notes) {
			if (n.replyTo && doomed.has(n.replyTo) && !doomed.has(n.id)) {
				doomed.add(n.id);
				grew = true;
			}
		}
	}
	return notes.filter((n) => !doomed.has(n.id));
}
