/**
 * Copy gives what is on screen: while a date cell is expanded to its full date-time, right-click
 * Copy and Copy row use the full text for that cell. Every other cell, and every cell when nothing
 * is expanded, still copies its shown text. Other actions (filter) keep using the shown value.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

const written: string[] = [];

vi.stubGlobal('navigator', {
	clipboard: {
		writeText: async (t: string) => {
			written.push(t);
		}
	}
});

import { copyPrimary, copyRow, type MenuTarget } from './cellMenuActions.js';
import { copyOverridesFor } from './date-expand.js';

const columns = ['Name', 'When', 'Due'];
const rowData = { Name: 'Acme', When: '7/1/27', Due: '7/2/27', __rowIdx__: 1 };
const fullValues = [undefined as unknown as Record<string, string>, { When: '07/01/2027 04:00:00' }];

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('copyOverridesFor', () => {
	it('returns the full value only for the expanded cell, in its own row', () => {
		expect(copyOverridesFor({ row: 1, col: 'When' }, fullValues, 1)).toEqual({ When: '07/01/2027 04:00:00' });
	});
	it('returns nothing when nothing is expanded, or a different row is', () => {
		expect(copyOverridesFor(null, fullValues, 1)).toBeUndefined();
		expect(copyOverridesFor({ row: 1, col: 'When' }, fullValues, 2)).toBeUndefined();
	});
	it('returns nothing when the expanded cell has no full value', () => {
		expect(copyOverridesFor({ row: 1, col: 'Name' }, fullValues, 1)).toBeUndefined();
		expect(copyOverridesFor({ row: 1, col: 'When' }, undefined, 1)).toBeUndefined();
	});
});

describe('Copy and Copy row with an expanded date cell', () => {
	beforeEach(() => {
		written.length = 0;
	});

	const cell = (column: string, copyOverrides?: Record<string, string>): MenuTarget => ({
		kind: 'cell',
		column,
		value: rowData[column as keyof typeof rowData],
		rowIndex: 1,
		rowData,
		columns,
		copyOverrides
	});

	it('Copy on the expanded cell copies the full date and time', async () => {
		copyPrimary(cell('When', { When: '07/01/2027 04:00:00' }));
		await flush();
		expect(written).toEqual(['07/01/2027 04:00:00']);
	});

	it('Copy on a different cell in that row still copies its shown text', async () => {
		copyPrimary(cell('Due', { When: '07/01/2027 04:00:00' }));
		await flush();
		expect(written).toEqual(['7/2/27']);
	});

	it('Copy with nothing expanded copies the shown text', async () => {
		copyPrimary(cell('When'));
		await flush();
		expect(written).toEqual(['7/1/27']);
	});

	it('Copy row puts the full text in the expanded cell\'s position and keeps the rest', async () => {
		copyRow(cell('Name', { When: '07/01/2027 04:00:00' }));
		await flush();
		expect(written).toEqual(['Acme\t07/01/2027 04:00:00\t7/2/27']);
	});

	it('Copy row with nothing expanded is unchanged', async () => {
		copyRow(cell('Name'));
		await flush();
		expect(written).toEqual(['Acme\t7/1/27\t7/2/27']);
	});

	it('the row header menu copies the whole row with the override', async () => {
		copyPrimary({ kind: 'row', rowIndex: 1, rowData, columns, copyOverrides: { When: '07/01/2027 04:00:00' } });
		await flush();
		expect(written).toEqual(['Acme\t07/01/2027 04:00:00\t7/2/27']);
	});

	it('the target keeps the shown value for other actions', () => {
		const t = cell('When', { When: '07/01/2027 04:00:00' });
		expect(t.value).toBe('7/1/27');
	});
});
