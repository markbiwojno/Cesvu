/**
 * src/lib/report/pdf-viewer-geometry.ts — the geometry of PdfViewer.svelte,
 * as pure functions, so the Document Notes Report can put a note's tag exactly
 * where the user dropped its pin.
 *
 * Three jobs:
 *
 *  1. pagePositionFromClick()   — a click in the viewer → { page, xFrac, yFrac }.
 *     Saved on new notes so their position is exact.
 *
 *  2. pagePositionFromOffset()  — runs PdfViewer's pin formula BACKWARDS for
 *     notes made before positions were saved. The viewer stores only
 *       offset = round( (clickY / scrollHeight) * docTextLength )
 *     and draws the pin at  y = (offset / docTextLength) * scrollHeight, so the
 *     pin's height is recoverable from the offset alone; subtracting the page
 *     layout (padding, page heights, gaps) turns it into a page + position.
 *     No x was ever saved, so x is left to the caller (the viewer draws these
 *     pins in the left margin).
 *
 *  3. pdfPointFromFractions()   — fractions of a page → PDF user-space
 *     coordinates, honouring the page's rotation and crop box.
 *
 * The layout constants mirror PdfViewer.svelte and must stay in sync with it.
 */

import type { PdfPinPosition } from '$lib/schema.js';

/** Viewer's page render scale (PdfViewer `scale` prop default). */
export const VIEWER_SCALE = 1.3;
/** Viewer's gap between pages in px (PdfViewer PAGE_GAP / `mb-4`). */
export const VIEWER_PAGE_GAP = 16;
/** Viewer's scroll-container padding in px (`p-4`). */
export const VIEWER_PADDING = 16;

/** The part of a DOMRect these functions need. */
export interface RectLike {
	left: number;
	top: number;
	width: number;
	height: number;
}

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

/**
 * Which page a click landed on and where in it. `slotRects` are the page
 * slots' viewport rectangles in page order. Returns null when the click hit
 * the gap between pages or the padding around them (no page to attribute it
 * to) — the caller then saves no position.
 */
export function pagePositionFromClick(
	slotRects: RectLike[],
	clientX: number,
	clientY: number
): PdfPinPosition | null {
	for (let i = 0; i < slotRects.length; i++) {
		const r = slotRects[i];
		if (r.width <= 0 || r.height <= 0) continue;
		if (
			clientX >= r.left &&
			clientX <= r.left + r.width &&
			clientY >= r.top &&
			clientY <= r.top + r.height
		) {
			return {
				page: i + 1,
				xFrac: clamp01((clientX - r.left) / r.width),
				yFrac: clamp01((clientY - r.top) / r.height)
			};
		}
	}
	return null;
}

export interface PageSizePt {
	/** Page width in PDF points, as displayed (rotation applied). */
	width: number;
	/** Page height in PDF points, as displayed (rotation applied). */
	height: number;
}

/**
 * Invert the viewer's offset→pin-height mapping for a note that has no saved
 * position. `pages` are the pages' DISPLAYED sizes in points (the viewer
 * renders each at VIEWER_SCALE). Returns the page and the vertical position
 * within it (yFrac from the page's top), or null when it can't be resolved.
 *
 * Exact when every page is the same size. The viewer sizes its slots from page
 * 1 until other pages are rendered, so documents with mixed page sizes can
 * drift slightly — treat the result as approximate there.
 */
export function pagePositionFromOffset(
	offset: number,
	docTextLength: number,
	pages: PageSizePt[]
): { page: number; yFrac: number } | null {
	if (docTextLength <= 0 || pages.length === 0) return null;

	const heights = pages.map((p) => p.height * VIEWER_SCALE);
	// scrollHeight = top padding + every page + a gap after each + bottom padding
	const total =
		VIEWER_PADDING * 2 + heights.reduce((a, h) => a + h + VIEWER_PAGE_GAP, 0);
	const frac = clamp01(offset / docTextLength);
	const y = frac * total; // the pin's centre, in scroll-content px

	let top = VIEWER_PADDING;
	for (let i = 0; i < heights.length; i++) {
		const h = heights[i];
		const last = i === heights.length - 1;
		if (y <= top + h || last) {
			// Inside this page (or in the leading/trailing padding → clamps to its edge).
			return { page: i + 1, yFrac: clamp01((y - top) / h) };
		}
		top += h + VIEWER_PAGE_GAP;
		// y fell in the gap before the next page → snap to that page's top edge.
		if (y < top) return { page: i + 2, yFrac: 0 };
	}
	return null;
}

export interface PageBox {
	/** CropBox (or MediaBox) lower-left x, in points. */
	x: number;
	/** CropBox (or MediaBox) lower-left y, in points. */
	y: number;
	/** Unrotated box width, in points. */
	width: number;
	/** Unrotated box height, in points. */
	height: number;
	/** Page /Rotate in degrees (0, 90, 180, 270; other values are normalised). */
	rotation: number;
}

/**
 * The inverse of pdfPointFromFractions: a point given as fractions of the
 * UNROTATED box (ux from its left edge, uy from its BOTTOM edge) → fractions of
 * the DISPLAYED page from its top-left, for a page with /Rotate `rotation`.
 */
export function userToDisplayFractions(
	uxFrac: number,
	uyFrac: number,
	rotation: number
): { fx: number; fy: number } {
	const rot = (((Math.round(rotation / 90) * 90) % 360) + 360) % 360;
	switch (rot) {
		case 90:
			return { fx: uyFrac, fy: uxFrac };
		case 180:
			return { fx: 1 - uxFrac, fy: uyFrac };
		case 270:
			return { fx: 1 - uyFrac, fy: 1 - uxFrac };
		default:
			return { fx: uxFrac, fy: 1 - uyFrac };
	}
}

/**
 * Convert a position given as fractions of the DISPLAYED page (from its
 * top-left, as the viewer measured it) to PDF user-space coordinates (origin
 * bottom-left of the unrotated page) — what pdf-lib draws in. Accounts for the
 * crop box offset and for /Rotate, which swaps and flips the axes.
 */
export function pdfPointFromFractions(
	xFrac: number,
	yFrac: number,
	box: PageBox
): { x: number; y: number } {
	const rot = (((Math.round(box.rotation / 90) * 90) % 360) + 360) % 360;
	const fx = clamp01(xFrac);
	const fy = clamp01(yFrac);
	let ux: number; // offset from the box's left edge, in unrotated space
	let uy: number; // offset from the box's BOTTOM edge, in unrotated space
	switch (rot) {
		case 90:
			// Displayed top-left corresponds to the unrotated bottom-left.
			ux = fy * box.width;
			uy = fx * box.height;
			break;
		case 180:
			ux = (1 - fx) * box.width;
			uy = fy * box.height;
			break;
		case 270:
			ux = (1 - fy) * box.width;
			uy = (1 - fx) * box.height;
			break;
		default:
			ux = fx * box.width;
			uy = (1 - fy) * box.height;
	}
	return { x: box.x + ux, y: box.y + uy };
}

/** A page slot's box in the scroll area's content coordinates (the slot's offsetLeft/Top/Width/Height). */
export interface SlotBox {
	left: number;
	top: number;
	width: number;
	height: number;
}

/**
* Where a saved pin position (fractions of its page, from the page's top-left) lands, in the
* same coordinates as `box`. The viewer draws pins inside the scrolled container, so with the
* slot's content-space box this is the pin's spot at any scroll position and window width: it
* is always the same point on the page that was clicked. Fractions outside 0-1 are clamped.
*/
export function pinSpotInSlot(box: SlotBox, xFrac: number, yFrac: number): { x: number; y: number } {
	return {
		x: box.left + clamp01(xFrac) * box.width,
		y: box.top + clamp01(yFrac) * box.height
	};
}
