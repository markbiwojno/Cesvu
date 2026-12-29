/**
 * Find which PDF text-layer spans hold a Key Fact, so the viewer can flash them.
 *
 * pdf.js splits one phrase across several spans and does not always keep the spaces between them,
 * so whitespace is ignored on both sides. Case and compatibility forms (for example the "fi"
 * ligature) are normalised first. Returns the indices of the spans that contain the match, in
 * order, or an empty list when the text is not on the page.
 */
function normalise(s: string): string {
	return s.normalize('NFKC').toLowerCase();
}

export function findFactSpans(spanTexts: string[], fact: string): number[] {
	const needle = normalise(fact).replace(/\s/g, '');
	if (needle === '') return [];

	// One entry per UTF-16 unit of the whitespace-free page text, recording the span it came from.
	let hay = '';
	const owner: number[] = [];
	spanTexts.forEach((text, spanIndex) => {
		const s = normalise(text);
		for (let k = 0; k < s.length; k++) {
			if (/\s/.test(s[k])) continue;
			hay += s[k];
			owner.push(spanIndex);
		}
	});

	const at = hay.indexOf(needle);
	if (at < 0) return [];

	const hit = new Set<number>();
	for (let k = at; k < at + needle.length; k++) hit.add(owner[k]);
	return [...hit].sort((a, b) => a - b);
}

/** One run of the document text. `base` is its absolute start offset; `hit` marks the fact. */
export interface TextRun {
	base: number;
	text: string;
	hit: boolean;
}

/**
 * Split the text around the characters [start, end) so the fact can be flashed. Each run keeps its
 * absolute offset, so pin and click positions still map back to the document.
 */
export function splitForFact(text: string, start: number, end: number): TextRun[] {
	const s = Math.max(0, Math.min(start, text.length));
	const e = Math.max(s, Math.min(end, text.length));
	if (e === s) return [{ base: 0, text, hit: false }];
	const runs: TextRun[] = [];
	if (s > 0) runs.push({ base: 0, text: text.slice(0, s), hit: false });
	runs.push({ base: s, text: text.slice(s, e), hit: true });
	if (e < text.length) runs.push({ base: e, text: text.slice(e), hit: false });
	return runs;
}

/** True when a vertical range lies fully inside the visible range. Used to skip scrolling for a fact already on screen. */
export function isRangeInView(top: number, bottom: number, viewTop: number, viewBottom: number): boolean {
	return top >= viewTop && bottom <= viewBottom;
}
