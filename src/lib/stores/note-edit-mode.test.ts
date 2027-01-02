import { describe, it, expect } from 'vitest';
import { canEditBody, parseEditMode } from '$lib/stores/note-edit-mode.js';

describe('parseEditMode', () => {
	it('defaults to annotate for missing or unknown values', () => {
		expect(parseEditMode(null)).toBe('annotate');
		expect(parseEditMode('bogus')).toBe('annotate');
	});

	it('keeps edit when it was stored', () => {
		expect(parseEditMode('edit')).toBe('edit');
	});
});

describe('canEditBody', () => {
	it('lets the author edit their own note in annotate mode', () => {
		expect(canEditBody({ mode: 'annotate', currentName: 'Sam', author: 'sam ', locked: false })).toBe(true);
	});

	it('blocks another person’s note in annotate mode', () => {
		expect(canEditBody({ mode: 'annotate', currentName: 'Kim', author: 'Sam', locked: false })).toBe(false);
	});

	it('lets edit mode change any unlocked note', () => {
		expect(canEditBody({ mode: 'edit', currentName: 'Kim', author: 'Sam', locked: false })).toBe(true);
	});

	it('locks a resolved or hidden note in both modes', () => {
		expect(canEditBody({ mode: 'edit', currentName: 'Sam', author: 'Sam', locked: true })).toBe(false);
		expect(canEditBody({ mode: 'annotate', currentName: 'Sam', author: 'Sam', locked: true })).toBe(false);
	});
});
