/**
* src/lib/report/auto/settings.ts - the customization settings for an automated
* report, with no drawing code (so the page can import it cheaply).
*
* LOCKED content (always in the PDF, whatever the user switches off): the cover
* block (title, file, worksheet, reporting period, currency, as-of date,
* generation date, SHA-256), the headline figures with their calculation basis,
* any caveat that changes a headline figure, and the footer with page numbers.
* The user can only toggle the five optional sections in SectionToggles.
*/

export type PageSize = 'Letter' | 'A4';
export type Orientation = 'portrait' | 'landscape';

export interface BrandLogo {
	/** PNG or JPG bytes. Omit to use the app logo. */
	bytes?: Uint8Array;
	format?: 'png' | 'jpg';
}

export interface SectionToggles {
	executiveSummary: boolean;
	charts: boolean;
	tables: boolean;
	observations: boolean;
	dataQuality: boolean;
}

export const ALL_SECTIONS: SectionToggles = {
	executiveSummary: true,
	charts: true,
	tables: true,
	observations: true,
	dataQuality: true
};

export const SECTION_LABELS: Record<keyof SectionToggles, string> = {
	executiveSummary: 'Executive summary',
	charts: 'Charts and graphs',
	tables: 'Data tables',
	observations: 'Observations and insights',
	dataQuality: 'Data quality assessment'
};

export interface ReportSettings {
	currency: string;
	pageSize: PageSize;
	orientation: Orientation;
	logo?: BrandLogo;
	/** Print the small Cesvu credit in every footer (default true). */
	branding?: boolean;
	/** Show the logo and "Automated Report" label at the top of the cover (default true). Independent of `branding`. */
	header?: boolean;
	/** Replaces the reporting period taken from the data (free text, e.g. "Q4 2026"). */
	periodOverride?: string;
	sections: SectionToggles;
	/** Aging reports: the selected as-of date (epoch ms, UTC); omit for the default. */
	asOf?: number | null;
}

export const DEFAULT_SETTINGS: ReportSettings = {
	currency: 'USD',
	pageSize: 'A4',
	orientation: 'portrait',
	sections: { ...ALL_SECTIONS }
};

/** Merge user settings over the defaults; unknown or missing section flags stay on. */
export function resolveSettings(partial: Partial<ReportSettings> | undefined): ReportSettings {
	const p = partial ?? {};
	return {
		...DEFAULT_SETTINGS,
		...p,
		sections: { ...ALL_SECTIONS, ...(p.sections ?? {}) }
	};
}
