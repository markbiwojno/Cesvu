/**
* src/lib/report/auto/layout-kit.ts - the pieces every specialised layout opens and
* closes with, so each layout file holds only what is particular to its report.
*
* LOCKED (drawn by openReport / closeReport / caveats, whatever the user switches off):
* cover details, key figures with their basis, caveats that change a headline figure,
* footer and page numbers. OPTIONAL (the five toggles): summary, charts, tables,
* observations, data quality.
*/

import type { QualityResult } from './data-quality.js';
import { createBrand, drawCover, drawFooters, heading, paragraph, noteBox, COLORS, SIZES, type Brand, type Cursor } from './brand.js';
import { keyFigures, type KeyFigure } from './blocks.js';
import { bullets, drawQualitySection, headlineCaveats } from './layout-common.js';
import type { LayoutInput } from './layout-financial.js';
import type { DrawResult, Fonts } from './report-module.js';

export interface Opened {
	brand: Brand;
	c: Cursor;
}

/** Cover (locked) and the Key figures block (locked). */
export async function openReport(fonts: Fonts, input: LayoutInput, figs: KeyFigure[], basis: string, notes: string[] = [], perRow = 4): Promise<Opened> {
	const { identity, settings, quality } = input;
	const brand = await createBrand(fonts.regular, fonts.bold, { pageSize: settings.pageSize, orientation: settings.orientation, logo: settings.logo, branding: settings.branding, header: settings.header });
	let c = drawCover(brand, identity);
	c = heading(brand, c, 'Key figures');
	c = keyFigures(brand, c, figs, perRow);
	if (basis) c = paragraph(brand, c, basis, { size: SIZES.small, color: COLORS.muted });
	c = noteBox(brand, c, headlineCaveats(quality, notes, settings.currency), 'warn');
	return { brand, c };
}

export async function closeReport(brand: Brand, input: LayoutInput): Promise<DrawResult> {
	drawFooters(brand, input.identity);
	const bytes = await brand.doc.save();
	return { bytes, replacedCharacterCount: brand.replaced(), pageCount: brand.pages.length };
}

export function summarySection(brand: Brand, c: Cursor, input: LayoutInput, lines: string[]): Cursor {
	if (!input.settings.sections.executiveSummary) return c;
	const cur = heading(brand, c, 'Executive summary');
	return bullets(brand, cur, lines);
}

export function observationsSection(brand: Brand, c: Cursor, input: LayoutInput, lines: string[]): Cursor {
	if (!input.settings.sections.observations) return c;
	const cur = heading(brand, c, 'Observations and insights');
	return lines.length > 0 ? bullets(brand, cur, lines) : paragraph(brand, cur, 'Nothing stands out beyond the figures above.', { color: COLORS.muted });
}

export function qualitySection(brand: Brand, c: Cursor, input: LayoutInput, discrepancies: string[] = []): Cursor {
	if (!input.settings.sections.dataQuality) return c;
	return drawQualitySection(brand, c, input.quality, input.settings.currency, discrepancies);
}

/** A heading + a note when a list is empty (an empty list is stated, never silently dropped). */
export function emptyNote(brand: Brand, c: Cursor, headingText: string, note: string): Cursor {
	const cur = heading(brand, c, headingText, 40);
	return paragraph(brand, cur, note, { color: COLORS.muted });
}

export const tone = (n: number | null, badWhenNegative = true): 'normal' | 'bad' => (n !== null && (badWhenNegative ? n < 0 : n > 0) ? 'bad' : 'normal');

export type { QualityResult };
