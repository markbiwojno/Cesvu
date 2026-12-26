import { describe, it, expect, vi } from 'vitest';
import { orderPageItems, pageItemsToText, buildPdfAiContext, parsePDFBytes } from './pdf.js';

const getDocumentProxy = vi.hoisted(() => vi.fn());
vi.mock('unpdf', () => ({ getDocumentProxy }));

const item = (str: string, x: number, y: number, width = 0, size = 10) => ({
	str,
	transform: [size, 0, 0, size, x, y],
	width
});

describe('orderPageItems / pageItemsToText', () => {
	it('orders lines top-to-bottom and fragments left-to-right', () => {
		const lines = orderPageItems([
			item('world', 60, 700),
			item('second', 10, 680),
			item('Hello', 10, 700)
		]);
		expect(lines.map((l) => l.map((i) => i.str))).toEqual([['Hello', 'world'], ['second']]);
	});

	it('treats items within the 2pt tolerance as the same line', () => {
		const lines = orderPageItems([item('a', 10, 700), item('b', 40, 699)]);
		expect(lines).toHaveLength(1);
	});

	it('carries x, baseline, width and font size through', () => {
		const [[first]] = orderPageItems([item('Hi', 12, 345, 18, 11)]);
		expect(first).toMatchObject({ str: 'Hi', x: 12, y: 345, width: 18, size: 11 });
	});

	it('returns no lines for empty input or items with no text', () => {
		expect(orderPageItems([])).toEqual([]);
		expect(orderPageItems([item('', 0, 0)])).toEqual([]);
	});

	it('pageItemsToText output is unchanged by the refactor', () => {
		const text = pageItemsToText([
			item('world', 60, 700),
			item('Hello', 10, 700),
			item('second   line', 10, 680)
		]);
		expect(text).toBe('Hello world\nsecond line');
	});

	it('pageItemsToText is empty for no items', () => {
		expect(pageItemsToText([])).toBe('');
	});
});

describe('buildPdfAiContext', () => {
	it('prefixes each page with a "Page N:" header', () => {
		expect(
			buildPdfAiContext([
				{ pageNumber: 1, text: 'one' },
				{ pageNumber: 2, text: 'two' }
			])
		).toBe('Page 1:\none\n\nPage 2:\ntwo');
	});
});


describe('parsePDFBytes password handling', () => {
	const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

	it('replaces pdf.js PasswordException with a plain message', async () => {
		const err = Object.assign(new Error('No password given'), { name: 'PasswordException' });
		getDocumentProxy.mockRejectedValueOnce(err);
		await expect(parsePDFBytes(bytes, 'locked.pdf')).rejects.toThrow(
			'This PDF is password-protected. Remove the password in a PDF editor and try again.'
		);
	});

	it('rethrows other load errors unchanged', async () => {
		const err = new Error('Invalid PDF structure');
		getDocumentProxy.mockRejectedValueOnce(err);
		await expect(parsePDFBytes(bytes, 'broken.pdf')).rejects.toBe(err);
	});
});
