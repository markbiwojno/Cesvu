import type { NoteAnchor } from '$lib/stores/notesStore.svelte.js';

/**
 * What a clicked note pin should ask the table viewer to show on the grid.
 * - 'cell': scroll to and flash one cell, or a whole column when rowIndex is -1.
 * - 'range': flash every covered cell without filtering (multi-cell note).
 * - null: nothing to flash (prose and row notes).
 */
export type PinJump =
	| { kind: 'cell'; sheet: string; column: string; rowIndex: number }
	| { kind: 'range'; anchor: Extract<NoteAnchor, { kind: 'range' }> }
	| null;

/** Map a note's anchor to the grid request a pin click should make. */
export function pinJumpFor(anchor: NoteAnchor): PinJump {
	if (anchor.kind === 'cell') {
		return { kind: 'cell', sheet: anchor.sheet, column: anchor.column, rowIndex: anchor.rowIndex };
	}
	if (anchor.kind === 'range') return { kind: 'range', anchor };
	return null;
}

/** Scroll sideways to a column header, only when it is not fully in view. */
export function scrollColumnIntoView(container: HTMLElement, column: string): void {
	const th = [...container.querySelectorAll<HTMLElement>('th[data-col]')].find((el) => el.dataset.col === column);
	if (!th) return;
	const box = container.getBoundingClientRect();
	const cell = th.getBoundingClientRect();
	if (cell.left >= box.left && cell.right <= box.right) return;
	container.scrollLeft += cell.left - box.left - Math.max(0, (box.width - cell.width) / 2);
}
