/**
 * The lock for the text-search reports (Key Facts, Playbook Search): they are unavailable when no
 * page of the document has readable text. One page with text keeps them available.
 */

import { describe, it, expect } from 'vitest';
import { hasReadableText, noTextHint, MIN_READABLE_CHARS, type PageInput } from './text-context.js';

const page = (n: number, text: string): PageInput => ({ page: n, text });
const TEXT = 'This page has plenty of readable words on it.';

describe('hasReadableText', () => {
	it('is true when a page has text', () => {
		expect(hasReadableText([page(1, TEXT)])).toBe(true);
	});

	it('is false for an empty document', () => {
		expect(hasReadableText([])).toBe(false);
	});

	it('is false when every page is empty or only whitespace', () => {
		expect(hasReadableText([page(1, ''), page(2, '   \n\t  '), page(3, '\u00a0 \n')])).toBe(false);
	});

	it('is true for a mixed PDF: one page with text is enough', () => {
		expect(hasReadableText([page(1, ''), page(2, ''), page(3, TEXT), page(4, '')])).toBe(true);
	});

	it('is false when every page holds only a stray character or two (page numbers, noise)', () => {
		expect(hasReadableText([page(1, '1'), page(2, '2 \n'), page(3, 'ii')])).toBe(false);
	});

	it('uses the same threshold the reports use for "readable"', () => {
		expect(hasReadableText([page(1, 'x'.repeat(MIN_READABLE_CHARS - 1))])).toBe(false);
		expect(hasReadableText([page(1, 'x'.repeat(MIN_READABLE_CHARS))])).toBe(true);
	});

	it('counts a document with no pages (a Word or text file) as one block of text', () => {
		expect(hasReadableText([{ page: null, text: TEXT }])).toBe(true);
		expect(hasReadableText([{ page: null, text: '' }])).toBe(false);
	});
});

describe('noTextHint', () => {
	it('is undefined, so the report is available, when there is text', () => {
		expect(noTextHint('pdf', [page(1, TEXT)])).toBeUndefined();
		expect(noTextHint('docx', [{ page: null, text: TEXT }])).toBeUndefined();
	});

	it('explains a PDF with no text, mentioning scanned images', () => {
		const hint = noTextHint('pdf', [page(1, ''), page(2, '')]);
		expect(hint).toBe('This PDF has no readable text (it may be scanned images), so there is nothing to search.');
	});

	it('has a plainer message for a document that is not a PDF', () => {
		expect(noTextHint('docx', [{ page: null, text: '' }])).toBe('This document has no text to search.');
		expect(noTextHint('txt', [{ page: null, text: '   ' }])).toBe('This document has no text to search.');
		expect(noTextHint(undefined, [])).toBe('This document has no text to search.');
	});

	it('does not lock a mixed PDF', () => {
		expect(noTextHint('pdf', [page(1, ''), page(2, TEXT)])).toBeUndefined();
	});
});
