/**
* src/lib/report/auto/report-module.ts - the shape every automated report fills in.
*
* A report module owns three things: its deterministic calculation, how that
* calculation is summarised in the preview (figures, missing information,
* warnings), and its page layout. analyze.ts and generate.ts only call these,
* so adding a report means adding a module and listing it in registry.ts.
*/

import type { ReportId } from './catalog.js';
import type { Mapping, QualityResult } from './data-quality.js';
import type { LayoutInput } from './layout-financial.js';

export interface PreviewFigure {
	label: string;
	value: string;
	/** Why the value is n/a, or a short basis. */
	note: string;
}

export interface CalcContext {
	currency: string;
	/** The user's chosen as-of date (epoch ms, UTC), for reports that age or date-check things. */
	asOf?: number | null;
}

export interface PreviewParts {
	figures: PreviewFigure[];
	/** Things the report cannot show, and why. */
	missingInformation: string[];
	/** Report-specific warnings (the common ones about excluded rows and blanks are added by analyze.ts). */
	warnings: string[];
	periodText: string;
	asOf?: number | null;
	asOfIsDefault?: boolean;
}

export interface DrawResult {
	bytes: Uint8Array;
	replacedCharacterCount: number;
	pageCount: number;
}

export type Fonts = { regular: ArrayBuffer | Uint8Array; bold: ArrayBuffer | Uint8Array };

export interface ReportModule<R = unknown> {
	id: ReportId;
	calculate(quality: QualityResult, mapping: Mapping, ctx: CalcContext): R;
	preview(result: R, quality: QualityResult, mapping: Mapping, ctx: CalcContext): PreviewParts;
	/** Extra identification lines for the cover (e.g. the as-of date). Always printed. */
	identityLines?(result: R): string[];
	draw(fonts: Fonts, input: LayoutInput, result: R): Promise<DrawResult>;
}

/** Fix the result type once, so the registry can hold modules of different result types. */
export function defineModule<R>(m: ReportModule<R>): ReportModule<unknown> {
	return m as unknown as ReportModule<unknown>;
}
