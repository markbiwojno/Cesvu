import { describe, expect, it } from 'vitest';
import { evaluate, type Filter } from './filter.js';
import {
	betweenTree,
	isNoValueOp,
	isRangeOp,
	parseRangeBounds,
	textBaseOf,
	textLeafOp
} from './filter-values.js';

describe('betweenTree', () => {
	const tree: Filter = betweenTree('Amount', '10', '20');

	it('includes both bounds', () => {
		expect(evaluate(tree, { Amount: '10' })).toBe(true);
		expect(evaluate(tree, { Amount: '15' })).toBe(true);
		expect(evaluate(tree, { Amount: '20' })).toBe(true);
	});

	it('excludes values outside the range', () => {
		expect(evaluate(tree, { Amount: '9.99' })).toBe(false);
		expect(evaluate(tree, { Amount: '20.01' })).toBe(false);
	});
});

describe('parseRangeBounds', () => {
	it('splits a lo,hi box and trims spaces', () => {
		expect(parseRangeBounds(' 5 , 9 ')).toEqual(['5', '9']);
	});

	it('returns null when a bound is blank or there are not two parts', () => {
		expect(parseRangeBounds('5,')).toBeNull();
		expect(parseRangeBounds('5')).toBeNull();
		expect(parseRangeBounds('1,2,3')).toBeNull();
	});
});

describe('text operator mapping', () => {
	it('maps dropdown bases to engine ops', () => {
		expect(textLeafOp('contains')).toBe('contains');
		expect(textLeafOp('eq')).toBe('eq');
		expect(textLeafOp('starts_with')).toBe('startsWith');
		expect(textLeafOp('ends_with')).toBe('endsWith');
	});

	it('maps engine ops back to dropdown bases', () => {
		expect(textBaseOf('eq')).toBe('eq');
		expect(textBaseOf('startsWith')).toBe('starts_with');
		expect(textBaseOf('endsWith')).toBe('ends_with');
		expect(textBaseOf('contains')).toBe('contains');
	});
});

describe('starts with / ends with leaves', () => {
	it('matches by prefix and suffix, case-insensitively', () => {
		const starts: Filter = { column: 'Name', op: 'startsWith', value: 'Mor' };
		const ends: Filter = { column: 'Name', op: 'endsWith', value: 'LEY' };
		expect(evaluate(starts, { Name: 'Morgan Stanley' })).toBe(true);
		expect(evaluate(starts, { Name: 'Stanley Morgan' })).toBe(false);
		expect(evaluate(ends, { Name: 'Morgan Stanley' })).toBe(true);
		expect(evaluate(ends, { Name: 'Stanley Morgan' })).toBe(false);
	});
});

describe('is empty leaves', () => {
	it('is true for blank and whitespace-only cells', () => {
		const empty: Filter = { column: 'Note', op: 'isEmpty' };
		expect(evaluate(empty, { Note: '' })).toBe(true);
		expect(evaluate(empty, { Note: '   ' })).toBe(true);
		expect(evaluate(empty, { Note: 'x' })).toBe(false);
	});

	it('negates cleanly under not', () => {
		const notEmpty: Filter = { not: { column: 'Note', op: 'isEmpty' } };
		expect(evaluate(notEmpty, { Note: 'x' })).toBe(true);
		expect(evaluate(notEmpty, { Note: '' })).toBe(false);
	});
});

describe('row-form helpers', () => {
	it('flags value-less and range operators', () => {
		expect(isNoValueOp('is_empty')).toBe(true);
		expect(isNoValueOp('not_is_empty')).toBe(true);
		expect(isNoValueOp('contains')).toBe(false);
		expect(isRangeOp('outside')).toBe(true);
		expect(isRangeOp('between')).toBe(true);
		expect(isRangeOp('gt')).toBe(false);
	});
});
