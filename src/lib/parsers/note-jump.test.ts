import { describe, it, expect } from 'vitest';
import { resolveNoteJump, type NoteJumpInput } from './note-jump.js';

const base: NoteJumpInput = {
	foundInRows: false,
	filterActive: false,
	fileCapped: true,
	indexReady: true,
	blockOpen: false,
	rowIndex: 400_000,
	previewRows: 250_000
};

describe('resolveNoteJump', () => {
	it('scrolls when the row is on screen', () => {
		expect(resolveNoteJump({ ...base, foundInRows: true })).toBe('in-view');
	});
	it('opens a file block for a row beyond the preview (the 250,000 bug)', () => {
		expect(resolveNoteJump(base)).toBe('open-block');
	});
	it('waits while the index is building instead of clamping', () => {
		expect(resolveNoteJump({ ...base, indexReady: false })).toBe('wait-index');
	});
	it('clears a filter first', () => {
		expect(resolveNoteJump({ ...base, filterActive: true })).toBe('clear-filter');
	});
	it('leaves an open block when the row is back in the preview range', () => {
		expect(resolveNoteJump({ ...base, rowIndex: 10, blockOpen: true })).toBe('close-block');
	});
	it('uses the legacy fallback for uncapped files', () => {
		expect(resolveNoteJump({ ...base, fileCapped: false })).toBe('legacy');
	});
});
