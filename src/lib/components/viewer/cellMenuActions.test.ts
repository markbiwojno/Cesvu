/**
 * Right-click "Add note" on a spreadsheet cell or column header must open the Notes pane,
 * so the user has somewhere to type. It used to create the note silently and leave the
 * pane shut, so the new note looked like nothing had happened.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { workspace } from '$lib/stores/workspace.svelte.js';
import { notesStore } from '$lib/stores/notesStore.svelte.js';
import { addCellNote, type MenuTarget } from './cellMenuActions.js';

const cellTarget: MenuTarget = {
	kind: 'cell',
	column: 'Amount',
	value: 120,
	rowIndex: 4,
	rowData: { Amount: 120, __rowIdx__: 7 },
	columns: ['Vendor', 'Amount'],
	sheet: 'Invoices'
};

const columnTarget: MenuTarget = {
	kind: 'column',
	column: 'Amount',
	columns: ['Vendor', 'Amount'],
	sheet: 'Invoices'
};

describe('addCellNote opens the Notes pane', () => {
	beforeEach(() => {
		workspace.closeDocument();
		workspace.closeOpenPane();
		workspace.clearFocusNote();
	});

	it('opens the pane for a cell note when it is closed', () => {
		expect(workspace.openPane).toBeNull();
		addCellNote(cellTarget);
		expect(workspace.openPane?.kind).toBe('notes');
	});

	it('asks for focus on the new cell note, anchored to the stable row index', () => {
		addCellNote(cellTarget);
		const note = notesStore.notes.find((n) => n.anchor.kind === 'cell' && n.anchor.column === 'Amount' && n.anchor.rowIndex === 7);
		expect(note).toBeDefined();
		expect(workspace.focusNoteId).toBe(note!.id);
	});

	it('opens the pane for a column note when it is closed', () => {
		addCellNote(columnTarget);
		expect(workspace.openPane?.kind).toBe('notes');
		const note = notesStore.notes.find((n) => n.anchor.kind === 'cell' && n.anchor.rowIndex === -1);
		expect(note).toBeDefined();
		expect(workspace.focusNoteId).toBe(note!.id);
	});

	it('leaves the pane open when it already is', () => {
		workspace.openNotesPane();
		addCellNote(cellTarget);
		expect(workspace.openPane?.kind).toBe('notes');
	});

	it('turns note pins on', () => {
		workspace.setNotesMode(false);
		addCellNote(cellTarget);
		expect(workspace.notesMode).toBe(true);
	});

	it('does nothing for a row target, which has no note anchor', () => {
		const before = notesStore.notes.length;
		addCellNote({ kind: 'row', rowIndex: 2, rowData: { Amount: 1 }, columns: ['Amount'], sheet: 'Invoices' });
		expect(notesStore.notes.length).toBe(before);
		expect(workspace.openPane).toBeNull();
	});
});