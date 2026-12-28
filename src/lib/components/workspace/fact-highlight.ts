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

/** True when a vertical range lies fully inside the visible range. Used to skip scrolling for a fact already on screen. */
export function isRangeInView(top: number, bottom: number, viewTop: number, viewBottom: number): boolean {
	return top >= viewTop && bottom <= viewBottom;
}
