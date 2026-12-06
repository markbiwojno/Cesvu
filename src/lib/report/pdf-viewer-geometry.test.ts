import { describe, it, expect } from 'vitest';
import {
	pagePositionFromClick,
	pagePositionFromOffset,
	pinSpotInSlot,
	pdfPointFromFractions,
	userToDisplayFractions,
	VIEWER_SCALE,
	VIEWER_PAGE_GAP,
	VIEWER_PADDING
} from './pdf-viewer-geometry.js';

const rect = (left: number, top: number, width: number, height: number) => ({
	left,
	top,
	width,
	height
});

describe('pagePositionFromClick', () => {
	// Two 400x600 pages stacked with a 16px gap, scrolled so page 1 starts at y=20.
	const slots = [rect(100, 20, 400, 600), rect(100, 636, 400, 600)];

	it('returns the page and fractions from its top-left', () => {
		expect(pagePositionFromClick(slots, 300, 320)).toEqual({ page: 1, xFrac: 0.5, yFrac: 0.5 });
		expect(pagePositionFromClick(slots, 100, 636)).toEqual({ page: 2, xFrac: 0, yFrac: 0 });
	});

	it('finds the second page', () => {
		const p = pagePositionFromClick(slots, 400, 936)!;
		expect(p.page).toBe(2);
		expect(p.xFrac).toBeCloseTo(0.75);
		expect(p.yFrac).toBeCloseTo(0.5);
	});

	it('returns null for a click in the gap between pages', () => {
		expect(pagePositionFromClick(slots, 300, 628)).toBeNull();
	});

	it('returns null for a click outside the page horizontally (side padding)', () => {
		expect(pagePositionFromClick(slots, 50, 300)).toBeNull();
	});

	it('is independent of scroll position and zoom (only rectangles matter)', () => {
		const a = pagePositionFromClick([rect(0, 0, 200, 300)], 50, 75);
		const b = pagePositionFromClick([rect(10, -500, 400, 600)], 110, -350);
		expect(a).toEqual(b);
	});

	it('skips zero-size slots', () => {
		expect(pagePositionFromClick([rect(0, 0, 0, 0)], 0, 0)).toBeNull();
	});
});

describe('pagePositionFromOffset: inverts PdfViewer pin formula', () => {
	// Same layout PdfViewer builds: padding, then each page + gap, then padding.
	const pages = Array.from({ length: 4 }, () => ({ width: 595, height: 842 }));
	const pageH = 842 * VIEWER_SCALE;
	const total = VIEWER_PADDING * 2 + 4 * (pageH + VIEWER_PAGE_GAP);
	const docLen = 100_000;

	/** PdfViewer.handleSurfaceClick: click at content-y -> offset. */
	const offsetForClick = (y: number) => Math.round((y / total) * docLen);

	it('round-trips a click in the middle of a page', () => {
		const clickY = VIEWER_PADDING + (pageH + VIEWER_PAGE_GAP) * 2 + pageH * 0.4; // page 3, 40% down
		const spot = pagePositionFromOffset(offsetForClick(clickY), docLen, pages)!;
		expect(spot.page).toBe(3);
		expect(spot.yFrac).toBeCloseTo(0.4, 2);
	});

	it('round-trips a click near the top of the first page', () => {
		const spot = pagePositionFromOffset(offsetForClick(VIEWER_PADDING + 30), docLen, pages)!;
		expect(spot.page).toBe(1);
		expect(spot.yFrac).toBeCloseTo(30 / pageH, 2);
	});

	it('snaps an offset that falls in a page gap to the top of the next page', () => {
		const gapY = VIEWER_PADDING + pageH + VIEWER_PAGE_GAP / 2;
		const spot = pagePositionFromOffset(offsetForClick(gapY), docLen, pages)!;
		expect(spot).toEqual({ page: 2, yFrac: 0 });
	});

	it('clamps offsets past either end', () => {
		expect(pagePositionFromOffset(-5, docLen, pages)).toMatchObject({ page: 1, yFrac: 0 });
		expect(pagePositionFromOffset(docLen * 2, docLen, pages)).toMatchObject({ page: 4, yFrac: 1 });
	});

	it('handles pages of different heights', () => {
		const mixed = [
			{ width: 595, height: 842 },
			{ width: 595, height: 300 },
			{ width: 595, height: 842 }
		];
		const hs = mixed.map((p) => p.height * VIEWER_SCALE);
		const tot = VIEWER_PADDING * 2 + hs.reduce((a, h) => a + h + VIEWER_PAGE_GAP, 0);
		const clickY = VIEWER_PADDING + hs[0] + VIEWER_PAGE_GAP + hs[1] * 0.5; // middle of page 2
		const spot = pagePositionFromOffset(Math.round((clickY / tot) * docLen), docLen, mixed)!;
		expect(spot.page).toBe(2);
		expect(spot.yFrac).toBeCloseTo(0.5, 2);
	});

	it('returns null when it cannot resolve (no text length / no pages)', () => {
		expect(pagePositionFromOffset(10, 0, pages)).toBeNull();
		expect(pagePositionFromOffset(10, 100, [])).toBeNull();
	});
});

describe('pdfPointFromFractions', () => {
	const upright = { x: 0, y: 0, width: 600, height: 800, rotation: 0 };

	it('maps display top-left to user-space top-left (y flips)', () => {
		expect(pdfPointFromFractions(0, 0, upright)).toEqual({ x: 0, y: 800 });
		expect(pdfPointFromFractions(1, 1, upright)).toEqual({ x: 600, y: 0 });
		expect(pdfPointFromFractions(0.5, 0.25, upright)).toEqual({ x: 300, y: 600 });
	});

	it('honours a crop box offset', () => {
		const cropped = { x: 50, y: 100, width: 400, height: 500, rotation: 0 };
		expect(pdfPointFromFractions(0, 0, cropped)).toEqual({ x: 50, y: 600 });
		expect(pdfPointFromFractions(1, 1, cropped)).toEqual({ x: 450, y: 100 });
	});

	it('accounts for 90/180/270 degree page rotation', () => {
		const b = (rotation: number) => ({ x: 0, y: 0, width: 600, height: 800, rotation });
		// Displayed top-left is a different physical corner on each rotation.
		expect(pdfPointFromFractions(0, 0, b(90))).toEqual({ x: 0, y: 0 });
		expect(pdfPointFromFractions(0, 0, b(180))).toEqual({ x: 600, y: 0 });
		expect(pdfPointFromFractions(0, 0, b(270))).toEqual({ x: 600, y: 800 });
	});

	it('normalises negative and >360 rotations', () => {
		const b = (rotation: number) => ({ x: 0, y: 0, width: 600, height: 800, rotation });
		expect(pdfPointFromFractions(0.3, 0.6, b(-90))).toEqual(pdfPointFromFractions(0.3, 0.6, b(270)));
		expect(pdfPointFromFractions(0.3, 0.6, b(450))).toEqual(pdfPointFromFractions(0.3, 0.6, b(90)));
	});

	it('clamps fractions outside 0..1', () => {
		expect(pdfPointFromFractions(-1, 2, upright)).toEqual({ x: 0, y: 0 });
	});
});

describe('userToDisplayFractions is the inverse of pdfPointFromFractions', () => {
	for (const rotation of [0, 90, 180, 270]) {
		it(`round-trips on a ${rotation} degree page`, () => {
			const box = { x: 0, y: 0, width: 600, height: 800, rotation };
			const user = pdfPointFromFractions(0.2, 0.7, box);
			const back = userToDisplayFractions(user.x / box.width, user.y / box.height, rotation);
			expect(back.fx).toBeCloseTo(0.2, 6);
			expect(back.fy).toBeCloseTo(0.7, 6);
		});
	}
});

describe('pinSpotInSlot', () => {
	const box = { left: 100, top: 1000, width: 400, height: 600 };

	it('puts the corners and the middle of the page where they belong', () => {
		expect(pinSpotInSlot(box, 0, 0)).toEqual({ x: 100, y: 1000 });
		expect(pinSpotInSlot(box, 1, 1)).toEqual({ x: 500, y: 1600 });
		expect(pinSpotInSlot(box, 0.5, 0.5)).toEqual({ x: 300, y: 1300 });
		expect(pinSpotInSlot(box, 0.25, 0.75)).toEqual({ x: 200, y: 1450 });
	});

	it('clamps fractions outside the page', () => {
		expect(pinSpotInSlot(box, -0.4, 1.7)).toEqual({ x: 100, y: 1600 });
	});

	it('lands on the clicked point: click -> fractions -> pin spot, at any scroll position', () => {
		// Scroll container at (50, 40) on screen, scrolled down 300px. Slot content box as above.
		const container = { left: 50, top: 40 };
		const scrollTop = 300;
		const viewportRect = rect(container.left + box.left, container.top + box.top - scrollTop, box.width, box.height);
		for (const [fx, fy] of [[0.1, 0.1], [0.5, 0.5], [0.93, 0.07], [0.02, 0.98]]) {
			const clientX = viewportRect.left + fx * viewportRect.width;
			const clientY = viewportRect.top + fy * viewportRect.height;
			const saved = pagePositionFromClick([viewportRect], clientX, clientY)!;
			const spot = pinSpotInSlot(box, saved.xFrac, saved.yFrac);
			// The click in content coordinates is what the pin must be drawn at.
			expect(spot.x).toBeCloseTo(clientX - container.left, 6);
			expect(spot.y).toBeCloseTo(clientY - container.top + scrollTop, 6);
		}
	});

	it('keeps the same spot on the page when the window is resized and the page moves sideways', () => {
		const saved = { xFrac: 0.3, yFrac: 0.6 };
		const narrow = pinSpotInSlot({ left: 16, top: 16, width: 400, height: 600 }, saved.xFrac, saved.yFrac);
		const wide = pinSpotInSlot({ left: 316, top: 16, width: 400, height: 600 }, saved.xFrac, saved.yFrac);
		expect(wide.x - narrow.x).toBe(300);
		expect(wide.y).toBe(narrow.y);
		expect(narrow.x - 16).toBeCloseTo(0.3 * 400, 6);
	});

	it('uses each page'+"'"+'s own size when pages differ', () => {
		const slots = [rect(100, 20, 400, 600), rect(140, 636, 320, 450)];
		const clientX = 140 + 0.5 * 320;
		const clientY = 636 + 0.5 * 450;
		const saved = pagePositionFromClick(slots, clientX, clientY)!;
		expect(saved.page).toBe(2);
		const spot = pinSpotInSlot({ left: 140, top: 636, width: 320, height: 450 }, saved.xFrac, saved.yFrac);
		expect(spot).toEqual({ x: clientX, y: clientY });
	});
});
