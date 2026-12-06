/**
* src/lib/report/word-cloud.ts - deterministic word-cloud layout for Text
* Column Analysis.
*
* Pure geometry: given words with weights and a function that measures text
* width, return where each word goes inside a box. Words are horizontal, the
* heaviest sits in the middle, and every other word spirals outward from the
* centre until it fits without touching one already placed. There is no
* randomness, so the same input always gives the same picture.
*
* Coordinates: x grows right, y grows DOWN from the box's top edge. The word's
* rectangle is { x, y, width, height }; `baseline` is where the text baseline
* sits (use it for drawing).
*/

export interface CloudWordInput {
	text: string;
	/** Rows containing the word; the largest weight gets the largest size. */
	weight: number;
	/** Hex colour (or any string the caller understands); passed through. */
	color: string;
}

export interface CloudWord {
	text: string;
	weight: number;
	color: string;
	size: number;
	x: number;
	y: number;
	width: number;
	height: number;
	baseline: number;
}

export interface CloudLayout {
	words: CloudWord[];
	/** Words that did not fit and were left out. */
	omitted: number;
}

export interface CloudOptions {
	width: number;
	height: number;
	/** Smallest and largest font size in points. */
	minSize?: number;
	maxSize?: number;
	/** Gap kept between words, in points. */
	padding?: number;
	/** Most words to place. */
	maxWords?: number;
}

/** Needs at least this many words to be worth drawing. */
export const MIN_CLOUD_WORDS = 8;

interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** Tolerance for floating-point error when a word fits its box exactly. */
const EPS = 1e-6;

const overlaps = (a: Rect, b: Rect) =>
	a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Font size for a weight: square-root scale so one huge word does not shrink the rest to nothing. */
export function sizeFor(weight: number, min: number, max: number, minSize: number, maxSize: number): number {
	if (max <= min) return (minSize + maxSize) / 2;
	const t = Math.sqrt((weight - min) / (max - min));
	return minSize + t * (maxSize - minSize);
}

/**
* Lay out a cloud. `measure(text, size)` must return the text's width in points
* at that font size. Words are placed heaviest first (ties by text), so the
* order of `input` does not matter.
*/
export function layoutWordCloud(
	input: ReadonlyArray<CloudWordInput>,
	measure: (text: string, size: number) => number,
	options: CloudOptions
): CloudLayout {
	const { width, height } = options;
	const minSize = options.minSize ?? 8;
	const maxSize = options.maxSize ?? 30;
	const pad = options.padding ?? 2;
	const maxWords = options.maxWords ?? 60;

	const sorted = input
		.filter((w) => w.text !== '' && w.weight > 0)
		.sort((a, b) => b.weight - a.weight || a.text.localeCompare(b.text))
		.slice(0, maxWords);
	if (sorted.length === 0 || width <= 0 || height <= 0) return { words: [], omitted: 0 };

	const weights = sorted.map((w) => w.weight);
	const lo = Math.min(...weights);
	const hi = Math.max(...weights);
	const placed: CloudWord[] = [];
	const rects: Rect[] = [];
	const cx = width / 2;
	const cy = height / 2;
	let omitted = 0;

	for (const w of sorted) {
		let size = sizeFor(w.weight, lo, hi, minSize, maxSize);
		let textW = measure(w.text, size);
		// A word wider than the box is shrunk to fit (but never below the minimum).
		if (textW + pad * 2 > width) {
			size = Math.max(minSize, (size * (width - pad * 2)) / textW);
			textW = measure(w.text, size);
		}
		const boxW = textW + pad * 2;
		const boxH = size * 1.15 + pad * 2;
		if (boxW > width + EPS || boxH > height + EPS) {
			omitted++;
			continue;
		}

		// Archimedean spiral from the centre; wider than tall, so stretch x.
		const stretch = width / height;
		let found: Rect | null = null;
		const maxSteps = 4000;
		for (let step = 0; step < maxSteps; step++) {
			const angle = step * 0.35;
			const radius = 1.2 * angle;
			const x = cx + radius * Math.cos(angle) * stretch - boxW / 2;
			const y = cy + radius * Math.sin(angle) - boxH / 2;
			if (x < -EPS || y < -EPS || x + boxW > width + EPS || y + boxH > height + EPS) {
				// Past the edge in every direction: nothing more to try.
				if (radius > Math.hypot(width, height)) break;
				continue;
			}
			const candidate = { x, y, w: boxW, h: boxH };
			if (!rects.some((r) => overlaps(candidate, r))) {
				found = candidate;
				break;
			}
		}
		if (!found) {
			omitted++;
			continue;
		}
		rects.push(found);
		placed.push({
			text: w.text,
			weight: w.weight,
			color: w.color,
			size,
			x: found.x + pad,
			y: found.y + pad,
			width: textW,
			height: size * 1.15,
			baseline: found.y + pad + size * 0.92
		});
	}
	return { words: placed, omitted: omitted + Math.max(0, input.filter((w) => w.text !== '' && w.weight > 0).length - sorted.length) };
}