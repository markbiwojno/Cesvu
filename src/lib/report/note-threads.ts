/**
 * src/lib/report/note-threads.ts — reply-thread helpers shared by the PDF reports (Cell
 * Commentary, Document Notes and Contract Risk).
 *
 * A reply is a note whose `replyTo` holds its parent's id, and it copies the parent's anchor.
 * These helpers say which thread a note belongs to, the colour it prints in, and the order its
 * thread prints in. Pure: no store and no DOM, so the reports and their tests can use them directly.
 */
import type { NoteColor } from '$lib/stores/note-colors.js';

/** The fields these helpers read from a note. Notes from notesStore satisfy it. */
export interface ThreadNote {
	id: string;
	replyTo?: string;
	createdAt: number;
	color?: NoteColor;
}

function indexById<T extends ThreadNote>(notes: readonly T[]): Map<string, T> {
	return new Map(notes.map((n) => [n.id, n] as const));
}

/**
 * The chain from a thread's root down to `note`, root first. A reply whose parent is missing is
 * treated as a root, and a cycle stops the walk, so the chain is always finite.
 */
function chainOf<T extends ThreadNote>(byId: Map<string, T>, note: T): T[] {
	const chain: T[] = [note];
	const seen = new Set<string>([note.id]);
	let parent = note.replyTo ? byId.get(note.replyTo) : undefined;
	while (parent && !seen.has(parent.id)) {
		chain.unshift(parent);
		seen.add(parent.id);
		parent = parent.replyTo ? byId.get(parent.replyTo) : undefined;
	}
	return chain;
}

/** The id of the root note of each note's thread. A top-level note is its own root. */
export function rootIds<T extends ThreadNote>(notes: readonly T[]): Map<string, string> {
	const byId = indexById(notes);
	return new Map(notes.map((n) => [n.id, chainOf(byId, n)[0].id] as const));
}

/**
 * The colour each note prints in. A note with its own colour keeps it. An uncoloured reply takes
 * its thread root's colour, so a whole thread prints in one colour. An uncoloured root stays
 * uncoloured (yellow).
 */
export function effectiveColours<T extends ThreadNote>(notes: readonly T[]): Map<string, NoteColor | undefined> {
	const byId = indexById(notes);
	return new Map(notes.map((n) => [n.id, n.color ?? chainOf(byId, n)[0].color] as const));
}

/**
 * The depth-first sort key of each note within its thread. The root's key is its negated time, so
 * the newest root comes first. Each reply's key holds its own time, so the oldest reply comes first
 * at every depth. Compare two keys with {@link compareThreadKeys}.
 */
export function threadKeys<T extends ThreadNote>(notes: readonly T[]): Map<string, number[]> {
	const byId = indexById(notes);
	return new Map(
		notes.map((n) => [n.id, chainOf(byId, n).map((c, i) => (i === 0 ? -c.createdAt : c.createdAt))] as const)
	);
}

/** Orders two thread keys: a note before its replies, and siblings in key order. */
export function compareThreadKeys(a: readonly number[], b: readonly number[]): number {
	for (let i = 0; i < Math.min(a.length, b.length); i++) {
		if (a[i] !== b[i]) return a[i] - b[i];
	}
	return a.length - b.length;
}

/** Every reply under each root, at any depth, in thread order. A root with no replies is absent. */
export function repliesByRoot<T extends ThreadNote>(notes: readonly T[]): Map<string, T[]> {
	const byId = indexById(notes);
	const keys = threadKeys(notes);
	const out = new Map<string, T[]>();
	for (const n of notes) {
		const chain = chainOf(byId, n);
		if (chain.length < 2) continue;
		const list = out.get(chain[0].id) ?? [];
		list.push(n);
		out.set(chain[0].id, list);
	}
	for (const list of out.values()) {
		list.sort((a, b) => compareThreadKeys(keys.get(a.id) ?? [], keys.get(b.id) ?? []));
	}
	return out;
}

/**
 * Each top-level note with every reply under it (at any depth), in thread order. A reply whose
 * parent is missing counts as top-level. Lets a report print a thread from its root note alone.
 */
export function threadRoots<T extends ThreadNote>(notes: readonly T[]): Array<{ root: T; replies: T[] }> {
	const roots = rootIds(notes);
	const under = repliesByRoot(notes);
	return notes
		.filter((n) => roots.get(n.id) === n.id)
		.map((root) => ({ root, replies: under.get(root.id) ?? [] }));
}
