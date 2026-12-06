/**
* src/lib/report/text-analysis-report.ts - turn TextColumnAnalysis results into
* the table sections pdf-writer.ts draws (Text Column Analysis report).
*
* One block of sections per analysed column, each headed with the column name.
* Empty sections are left out, long lists are capped (and say so), and the
* wording stays neutral: groups, near-duplicates and unusual entries describe
* the text, they do not say a description is wrong.
*/

import type { ReportLine, ReportTableSection, ReportVisuals, WordCloudSpec } from './pdf-writer.js';
import { COMMON_SHARE, type TextColumnAnalysis } from './text-analysis.js';
import { GENERALIST_MIN, SPECIALIST_MAX, type DuplicateCluster } from './text-groups.js';
import { MIN_CLOUD_WORDS } from './word-cloud.js';

export const TOP_OFFERINGS = 25;
export const TOP_TERMS = 30;
export const TOP_PHRASES = 15;
export const MAX_DUPLICATE_CLUSTERS = 15;
export const MAX_UNUSUAL = 60;
export const MAX_MERGES = 40;
/** Longest piece of a description shown in a table cell. */
export const CELL_TEXT_LIMIT = 140;
/** Row numbers per table line in a long list, so one cell never grows taller than a page. */
export const ROWS_PER_LINE = 8;
/** Most row numbers listed for one group of same or similar descriptions; the rest are counted. */
export const MAX_LISTED_ROWS = 500;

export const TEXT_ANALYSIS_METHOD_LINES: string[] = [
	'Method: each description is split into separate offerings (at commas, semicolons, bullets, double spaces, dashes, "&" and slashes) and into words; word forms are counted together (remodel, remodeling).',
	`Terms found in at least ${Math.round(COMMON_SHARE * 100)}% of rows are marked "common across the column". Every count comes from this column only; nothing is compared with outside data.`,
	'Groups, near-duplicates and unusual entries describe the wording only. They do not say what a business does or whether an entry is wrong. Row numbers count data rows, not the header.'
];

export interface ColumnAnalysis {
	column: string;
	analysis: TextColumnAnalysis;
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

/** How a near-duplicate cluster is described: exact text, same terms, or mostly shared terms. */
function duplicateLabel(c: DuplicateCluster): string {
	if (c.exact) return 'same text';
	if (c.similarity >= 0.999) return 'same terms in a different order or form';
	return `similar wording (at least ${Math.round(c.similarity * 100)}% shared terms)`;
}

/** One line of text, whitespace collapsed, cut to `max` characters. */
export function clip(text: string, max = CELL_TEXT_LIMIT): string {
	const t = text.replace(/\s+/g, ' ').trim();
	return t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t;
}

function samples(lines: ReportLine[], cols: string[], max: number): string[][] {
	return cols.map((_, i) =>
		lines.slice(0, max).map((l) => (l.kind === 'group-header' ? l.label : (l.cells[i] ?? '')))
	);
}

function section(heading: string, columns: string[], lines: ReportLine[]): ReportTableSection {
	return { heading, columns, columnSamples: samples(lines, columns, 30), lines };
}

const data = (...cells: string[]): ReportLine => ({ kind: 'data', cells });
const head = (label: string): ReportLine => ({ kind: 'group-header', label });
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Summary lines for the top of the report. */
export function buildTextAnalysisKpis(results: ColumnAnalysis[]): string[] {
	const lines = [`Columns analyzed: ${results.length.toLocaleString()}`];
	for (const { column, analysis: a } of results) {
		lines.push(
			`${column}: ${plural(a.filled, 'description')}` +
				(a.blank > 0 ? `, ${plural(a.blank, 'blank cell')}` : '') +
				`, median ${a.words.median} word${a.words.median === 1 ? '' : 's'}`
		);
	}
	return lines;
}

/** Cloud colours: grey for terms common across the column, one warm hue for the rest. */
export const CLOUD_COMMON_COLOR = '#8a8580';
export const CLOUD_DISTINCT_COLOR = '#b3502a';
/** Most terms offered to the cloud layout. */
export const CLOUD_MAX_WORDS = 60;

/**
* One word cloud per column that has enough terms (MIN_CLOUD_WORDS). Size shows
* the number of rows using the word; colour separates terms found in many rows
* ("common across the column") from the rest, matching the key terms table.
*/
export function buildTextAnalysisVisuals(results: ColumnAnalysis[]): ReportVisuals | undefined {
	const clouds: WordCloudSpec[] = [];
	for (const { column, analysis: a } of results) {
		if (a.terms.length < MIN_CLOUD_WORDS) continue;
		clouds.push({
			title: column + ': word cloud',
			subtitle: 'Word size shows how many rows use the word. Grey words appear in many rows; coloured words are less common.',
			words: a.terms.slice(0, CLOUD_MAX_WORDS).map((t) => ({
				text: t.term,
				weight: t.rows,
				color: t.common ? CLOUD_COMMON_COLOR : CLOUD_DISTINCT_COLOR
			}))
		});
	}
	return clouds.length > 0 ? { clouds } : undefined;
}

/** Notes for the warnings block (row cap, nothing to analyse). */
export function buildTextAnalysisWarnings(results: ColumnAnalysis[]): string[] {
	const out: string[] = [];
	for (const { column, analysis: a } of results) {
		if (a.truncated) {
			out.push(`${column}: only the first ${a.filled.toLocaleString()} non-blank descriptions were analysed.`);
		}
		if (a.filled === 0) out.push(`${column}: no text found, so there is nothing to analyse.`);
	}
	return out;
}

function overviewSection(column: string, a: TextColumnAnalysis): ReportTableSection {
	const lines: ReportLine[] = [
		data('Descriptions analysed', a.filled.toLocaleString()),
		data('Blank cells', a.blank.toLocaleString()),
		data('Words per description (shortest)', String(a.words.min)),
		data('Words per description (median)', String(a.words.median)),
		data('Words per description (90% are this long or shorter)', String(a.words.p90)),
		data('Words per description (longest)', String(a.words.max)),
		head('Descriptions by length (words)')
	];
	for (const b of a.histogram) {
		lines.push(data(b.label, `${b.count.toLocaleString()} (${pct(a.filled ? b.count / a.filled : 0)})`));
	}
	const br = a.breadth;
	if (br.focused + br.middle + br.broad > 0) {
		lines.push(head('Offerings listed per description'));
		lines.push(data(`Focused (1 to ${SPECIALIST_MAX})`, plural(br.focused, 'description')));
		lines.push(data(`Middle (${SPECIALIST_MAX + 1} to ${GENERALIST_MIN - 1})`, plural(br.middle, 'description')));
		lines.push(data(`Broad (${GENERALIST_MIN} or more)`, plural(br.broad, 'description')));
		lines.push(data('Median offerings per description', String(br.median)));
		lines.push(data('Most offerings in one description', String(br.max)));
		if (br.widest.length > 0) {
			lines.push(head('Descriptions listing the most offerings'));
			for (const w of br.widest) {
				lines.push(data(`Row ${w.row} (${plural(w.offerings, 'offering')})`, clip(w.text)));
			}
		}
	}
	return section(`${column}: overview`, ['Measure', 'Value'], lines);
}

/** Build every section for the analysed columns, in a fixed order per column. */
export function buildTextAnalysisSections(results: ColumnAnalysis[]): ReportTableSection[] {
	const out: ReportTableSection[] = [];
	for (const { column, analysis: a } of results) {
		if (a.filled === 0) continue;
		out.push(overviewSection(column, a));

		if (a.offerings.length > 0) {
			const shown = a.offerings.slice(0, TOP_OFFERINGS);
			out.push(
				section(
					`${column}: most listed offerings` +
						(a.offerings.length > shown.length ? ` (top ${shown.length} of ${a.offerings.length.toLocaleString()})` : ''),
					['Offering', 'Rows', 'Share of rows'],
					shown.map((o) => data(clip(o.offering, 80), o.rows.toLocaleString(), pct(o.share)))
				)
			);
		}

		if (a.terms.length > 0) {
			const shown = a.terms.slice(0, TOP_TERMS);
			out.push(
				section(
					`${column}: key terms` +
						(a.terms.length > shown.length ? ` (top ${shown.length} of ${a.terms.length.toLocaleString()})` : ''),
					['Term', 'Rows', 'Share of rows', 'Note'],
					shown.map((t) => data(t.term, t.rows.toLocaleString(), pct(t.share), t.common ? 'common across the column' : ''))
				)
			);
		}

		if (a.phrases.length > 0) {
			out.push(
				section(
					`${column}: repeated phrases`,
					['Phrase', 'Rows', 'Share of rows', 'Note'],
					a.phrases.slice(0, TOP_PHRASES).map((p) => data(p.term, p.rows.toLocaleString(), pct(p.share), p.common ? 'common across the column' : ''))
				)
			);
		}

		if (a.groups.length > 0) {
			const lines: ReportLine[] = [];
			for (const g of a.groups) {
				lines.push(head(`${g.terms.join(', ')}  -  ${plural(g.rows, 'row')} (${pct(g.share)})`));
				for (const e of g.examples) lines.push(data(`Row ${e.row}`, clip(e.text)));
			}
			out.push(section(`${column}: terms that appear together`, ['Where', 'Example description'], lines));
		}

		if (a.duplicates.length > 0) {
			const shown = a.duplicates.slice(0, MAX_DUPLICATE_CLUSTERS);
			const lines: ReportLine[] = [];
			for (const c of shown) {
				const more = c.size > c.items.length ? `, showing ${c.items.length}` : '';
				lines.push(
					head(`${plural(c.size, 'row')}: ${duplicateLabel(c)}${more}`)
				);
				for (const it of c.items) lines.push(data(`Row ${it.row}`, clip(it.text)));
				if (c.size > c.items.length) {
					const listed = c.rows.slice(0, MAX_LISTED_ROWS);
					for (let k = 0; k < listed.length; k += ROWS_PER_LINE) {
						const label = k > 0 ? '' : c.rows.length > listed.length ? `First ${listed.length.toLocaleString()} rows` : 'All rows';
						lines.push(data(label, listed.slice(k, k + ROWS_PER_LINE).join(', ')));
					}
					if (c.rows.length > listed.length) {
						lines.push(data('', `and ${(c.rows.length - listed.length).toLocaleString()} more rows`));
					}
				}
			}
			out.push(
				section(
					`${column}: same or similar descriptions` +
						(a.duplicates.length > shown.length ? ` (largest ${shown.length} of ${a.duplicates.length.toLocaleString()} groups)` : ''),
					['Row', 'Description'],
					lines
				)
			);
		}

		if (a.unusual.length > 0) {
			const shown = a.unusual.slice(0, MAX_UNUSUAL);
			out.push(
				section(
					`${column}: entries that stand out` +
						(a.unusual.length > shown.length ? ` (first ${shown.length} of ${a.unusual.length.toLocaleString()})` : ''),
					['Row', 'Description', 'Why it stands out'],
					shown.map((u) => data(String(u.row), clip(u.text), u.reasons.map((r) => r.label).join('; ')))
				)
			);
		}

		if (a.merges.length > 0) {
			const shown = a.merges.slice(0, MAX_MERGES);
			out.push(
				section(
					`${column}: spelling variants counted together`,
					['Written as', 'Counted as', 'Rows', 'Times written', 'Times counted as'],
					shown.map((m) =>
						data(m.from, m.to, m.rows.slice(0, 6).join(', ') + (m.rows.length > 6 ? ', ...' : ''), String(m.fromCount), String(m.toCount))
					)
				)
			);
		}
	}
	return out;
}