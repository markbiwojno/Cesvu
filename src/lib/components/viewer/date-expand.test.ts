/**
 * The Excel view's double-click "show full date and time" rules: what a cell shows, and how the
 * expanded state changes on double-click, click, and with no hidden time.
 */

import { describe, it, expect } from 'vitest';
import { fullValueFor, isExpanded, cellText, toggleExpanded, afterClick, type ExpandedCell } from './date-expand.js';

const full = [undefined as unknown as Record<string, string>, { When: '07/01/2027 04:00:00' }];

describe('fullValueFor', () => {
	it('finds the full value by original row index and header', () => {
		expect(fullValueFor(full, 1, 'When')).toBe('07/01/2027 04:00:00');
	});
	it('is undefined for rows or columns with nothing hidden, and when there is no list', () => {
		expect(fullValueFor(full, 0, 'When')).toBeUndefined();
		expect(fullValueFor(full, 1, 'Other')).toBeUndefined();
		expect(fullValueFor(full, 9, 'When')).toBeUndefined();
		expect(fullValueFor(undefined, 1, 'When')).toBeUndefined();
	});
});

describe('cellText', () => {
	it('shows the date until expanded, then the full value', () => {
		expect(cellText('7/1/27', '07/01/2027 04:00:00', false)).toBe('7/1/27');
		expect(cellText('7/1/27', '07/01/2027 04:00:00', true)).toBe('07/01/2027 04:00:00');
	});
	it('ignores expansion when there is no full value, and renders null as empty', () => {
		expect(cellText('7/1/27', undefined, true)).toBe('7/1/27');
		expect(cellText(null, undefined, false)).toBe('');
		expect(cellText(undefined, undefined, false)).toBe('');
		expect(cellText(12, undefined, false)).toBe('12');
	});
});

describe('toggleExpanded', () => {
	it('expands a cell with a full value, and collapses it on the next double-click', () => {
		const on = toggleExpanded(null, 1, 'When', '07/01/2027 04:00:00');
		expect(on).toEqual({ row: 1, col: 'When' });
		expect(toggleExpanded(on, 1, 'When', '07/01/2027 04:00:00')).toBeNull();
	});
	it('moves the expansion to another cell with a full value', () => {
		const a: ExpandedCell = { row: 1, col: 'When' };
		expect(toggleExpanded(a, 3, 'When', 'x')).toEqual({ row: 3, col: 'When' });
	});
	it('does nothing on a cell with nothing hidden, keeping any other expansion', () => {
		expect(toggleExpanded(null, 0, 'When', undefined)).toBeNull();
		const a: ExpandedCell = { row: 1, col: 'When' };
		expect(toggleExpanded(a, 0, 'Name', undefined)).toBe(a);
	});
});

describe('afterClick and isExpanded', () => {
	it('keeps the expansion when the same cell is clicked, and collapses it for any other cell', () => {
		const a: ExpandedCell = { row: 1, col: 'When' };
		expect(afterClick(a, 1, 'When')).toBe(a);
		expect(afterClick(a, 2, 'When')).toBeNull();
		expect(afterClick(a, 1, 'Name')).toBeNull();
		expect(afterClick(null, 1, 'When')).toBeNull();
	});
	it('matches on both row and column', () => {
		const a: ExpandedCell = { row: 1, col: 'When' };
		expect(isExpanded(a, 1, 'When')).toBe(true);
		expect(isExpanded(a, 1, 'Name')).toBe(false);
		expect(isExpanded(a, 2, 'When')).toBe(false);
		expect(isExpanded(null, 1, 'When')).toBe(false);
	});
});
