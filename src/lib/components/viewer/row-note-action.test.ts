/**
 * Row-number right-click "Add note to row": creates ONE whole-row note on the row's stable original
 * index, keeps cell notes on that row, and opens the Notes pane focused on the new note.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { workspace } from '$lib/stores/workspace.svelte.js';
import { notesStore } from '$lib/stores/notesStore.svelte.js';
import { buildRowAnchor } from '$lib/stores/note-range.js';
import { addCellNote, addRowNote, rowAnchorOf, type MenuTarget } from './cellMenuActions.js';

const rowTarget: MenuTarget = {
	kind: 'row',
	rowIndex: 4,
	rowNumber: 8,
	rowData: { Amount: 120, __rowIdx__: 7 },
	columns: ['Vendor', 'Amount'],
	sheet: 'Invoices'
};

describe('row notes from the row number', () => {
	beforeEach(() => {
		notesStore.clear();
		workspace.closeDocument();
		workspace.closeOpenPane();
		workspace.clearFocusNote();
	});

	it('anchors to the stable original row index, not the display index', () => {
		const a = rowAnchorOf(rowTarget);
		expect(a).toEqual({ kind: 'row', sheet: 'Invoices', runs: [[7, 7]] });
	});

	it('falls back to the row number when the row has no stamp', () => {
		const a = rowAnchorOf({ ...rowTarget, rowData: { Amount: 1 } });
		expect(a?.runs).toEqual([[7, 7]]);
	});

	it('is not offered for cell or column targets', () => {
		expect(rowAnchorOf({ ...rowTarget, kind: 'cell' })).toBeNull();
		expect(rowAnchorOf({ ...rowTarget, kind: 'column' })).toBeNull();
	});

	it('adds one row note, opens the pane and focuses it', () => {
		addRowNote(rowAnchorOf(rowTarget)!);
		expect(notesStore.notes).toHaveLength(1);
		expect(notesStore.notes[0].anchor.kind).toBe('row');
		expect(workspace.openPane?.kind).toBe('notes');
		expect(workspace.focusNoteId).toBe(notesStore.notes[0].id);
		expect(workspace.notesMode).toBe(true);
	});

	it('keeps an existing cell note on the same row', () => {
		addCellNote({ ...rowTarget, kind: 'cell', column: 'Amount', value: 120 });
		addRowNote(buildRowAnchor('Invoices', [7]));
		const kinds = notesStore.notes.map((n) => n.anchor.kind).sort();
		expect(kinds).toEqual(['cell', 'row']);
	});

	it('one note for a multi-row selection', () => {
		addRowNote(buildRowAnchor('Invoices', [3, 4, 5, 9]));
		expect(notesStore.notes).toHaveLength(1);
	});
});
