/**
* src/lib/report/auto/period.ts - reporting-period text shared by the preview and the PDF.
*/

import { formatDate, NOT_AVAILABLE } from './format.js';

/** "2026-10-02 to 2026-12-30", one date when both ends match, or "n/a (reason)". */
export function formatPeriodText(start: number | null, end: number | null, whyNot: string): string {
	if (start === null || end === null) return NOT_AVAILABLE + ' (' + whyNot + ')';
	return start === end ? formatDate(start) : formatDate(start) + ' to ' + formatDate(end);
}