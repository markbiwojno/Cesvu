/**
* src/lib/report/auto/detect.ts - decide which automated reports a worksheet
* supports, with a 0-100 confidence score and the evidence behind it.
*
* Evidence used (all rule-based, nothing is guessed silently):
*   - column names: exact, synonym, then fuzzy (edit distance, shared words)
*   - data types: a date column must hold dates, an amount column numbers
*   - the worksheet name
*   - column relationships (balance = total - paid) checked on the valid rows
*   - header words that point to a DIFFERENT report ("Vendor" on a receivables sheet)
*
* A required field with no column caps the score below the confirm line, so a
* report is never offered as ready on a guess. Where two columns fit a field
* equally well the match is marked ambiguous and held below the ready line.
* The user can override any mapping; the report is then re-scored.
*/

import { damerauLevenshtein } from '../text-spelling.js';
import { classifyRows, isTotalsRow, readField, type FieldType, type Mapping, type QualityResult } from './data-quality.js';
import type { CatalogField, ReportDefinition, ReportId } from './catalog.js';
import type { SheetData, WorkbookData } from './sheet-data.js';

export interface Thresholds {
	/** Score at or above this is ready to generate. */
	ready: number;
	/** Score at or above this (and below ready) needs the user's confirmation. */
	confirm: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { ready: 80, confirm: 60 };

export type DetectionStatus = 'ready' | 'confirm' | 'unsupported';

export function statusFor(score: number, t: Thresholds = DEFAULT_THRESHOLDS): DetectionStatus {
	if (t.ready <= t.confirm) throw new Error('The ready threshold must be higher than the confirm threshold');
	if (score >= t.ready) return 'ready';
	if (score >= t.confirm) return 'confirm';
	return 'unsupported';
}

export type MatchMethod = 'exact' | 'synonym' | 'fuzzy' | 'user' | 'none';

export interface ColumnAlternative {
	column: number;
	header: string;
	confidence: number;
}

export interface ColumnMatch {
	field: string;
	label: string;
	required: boolean;
	column: number | null;
	header: string;
	/** 0-1: how well the name matches, before the data type check. */
	confidence: number;
	method: MatchMethod;
	/** 0-1: share of the column's values that can be read as the field's type. */
	typeFit: number;
	/** Other columns that also fit, best first. */
	alternatives: ColumnAlternative[];
	/** True when another column fits about as well, so the choice is a guess. */
	ambiguous: boolean;
}

export interface ColumnInfo {
	index: number;
	header: string;
	/** Share of the column's non-blank values readable as each type. */
	fit: Record<FieldType, number>;
	nonBlank: number;
}

export interface RelationshipResult {
	id: string;
	description: string;
	/** Valid rows the check could be run on. */
	tested: number;
	/** Rows where the columns agree. */
	agreed: number;
}

export interface DetectionResult {
	reportId: ReportId;
	title: string;
	sheetIndex: number;
	sheetName: string;
	score: number;
	status: DetectionStatus;
	mapping: Mapping;
	matches: ColumnMatch[];
	columns: ColumnInfo[];
	relationships: RelationshipResult[];
	evidence: string[];
	warnings: string[];
	quality: QualityResult;
}

export interface DetectOptions {
	thresholds?: Thresholds;
	/** User corrections: field key -> column index (or null to say "no column"). */
	overrides?: Mapping;
}

// ---------------------------------------------------------------------------
// Name matching
// ---------------------------------------------------------------------------

/** Lowercase, "&" -> "and", everything but letters and digits -> a single space. */
export function normalizeName(s: string): string {
	return s
		.toLowerCase()
		.replace(/&/g, ' and ')
		.replace(/[^a-z0-9]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

const tokens = (s: string) => (s === '' ? [] : s.split(' '));

/** Fuzzy edit-distance matches below this similarity are ignored. */
const FUZZY_MIN = 0.82;

interface NameScore {
	confidence: number;
	method: MatchMethod;
}

/** How well one header matches one field (best over its label and synonyms). */
export function scoreName(header: string, field: Pick<CatalogField, 'label' | 'synonyms'>): NameScore {
	const h = normalizeName(header);
	if (h === '') return { confidence: 0, method: 'none' };
	const label = normalizeName(field.label);
	if (h === label) return { confidence: 1, method: 'exact' };
	const syns = field.synonyms.map(normalizeName);
	if (syns.includes(h)) return { confidence: 0.92, method: 'synonym' };

	let best: NameScore = { confidence: 0, method: 'none' };
	const hTokens = tokens(h);
	for (const name of [label, ...syns]) {
		const nTokens = tokens(name);
		// All words of a multi-word name appear in the header ("Invoice Total Amount" has "invoice total").
		if (nTokens.length >= 2 && nTokens.every((t) => hTokens.includes(t)) && hTokens.length <= nTokens.length + 2) {
			if (0.7 > best.confidence) best = { confidence: 0.7, method: 'fuzzy' };
		}
		const dist = damerauLevenshtein(h, name, Math.ceil(Math.max(h.length, name.length) * 0.2));
		const ratio = 1 - dist / Math.max(h.length, name.length);
		if (ratio >= FUZZY_MIN) {
			const c = 0.6 + ((ratio - FUZZY_MIN) / (1 - FUZZY_MIN)) * 0.25;
			if (c > best.confidence) best = { confidence: c, method: 'fuzzy' };
		}
	}
	return best;
}

// ---------------------------------------------------------------------------
// Data types
// ---------------------------------------------------------------------------

const FIT_SAMPLE_ROWS = 500;

/** Share of a column's non-blank values that can be read as each type. */
export function columnFit(sheet: SheetData, index: number): ColumnInfo {
	let nonBlank = 0;
	let number = 0;
	let date = 0;
	let numericOrDate = 0;
	let seen = 0;
	for (const row of sheet.rows) {
		if (seen >= FIT_SAMPLE_ROWS) break;
		if (isTotalsRow(row)) continue;
		seen++;
		const cell = row.cells[index];
		if (!cell || cell.kind === 'blank') continue;
		nonBlank++;
		if (readField(cell, 'number').problem === null) number++;
		if (readField(cell, 'date').problem === null) date++;
		if (cell.kind === 'number' || cell.kind === 'date') numericOrDate++;
	}
	const share = (n: number) => (nonBlank === 0 ? 0 : n / nonBlank);
	return {
		index,
		header: sheet.headers[index] ?? '',
		nonBlank,
		fit: {
			number: share(number),
			date: share(date),
			// Words and codes: a column that is almost all numbers or dates is not a name column.
			text: nonBlank === 0 ? 0 : 1 - numericOrDate / nonBlank
		}
	};
}

/** A column must read as the field's type at least this often to be offered for it. */
export const MIN_TYPE_FIT = 0.6;

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

const SHEET_NAME_BONUS = 5;
const CONFLICT_PENALTY = 8;
const CONFLICT_PENALTY_MAX = 24;
const RELATIONSHIP_BONUS = 10;
const RELATIONSHIP_PENALTY = 15;
const HIGH_EXCLUSION_PENALTY = 20;
/** A required field with no column keeps the score below the confirm line. */
const REQUIRED_MISSING_CAP = 59;
const AMBIGUOUS_CONFIDENCE_CAP = 0.7;
const AMBIGUITY_MARGIN = 0.05;

function fieldWeight(f: CatalogField): number {
	return (f.policy === 'required' ? 2 : 1) * (f.weight ?? 1);
}

interface Candidate {
	field: CatalogField;
	column: number;
	header: string;
	confidence: number;
	method: MatchMethod;
	typeFit: number;
}

/** Map fields to columns: strongest matches first, each column used once. */
function autoMap(sheet: SheetData, def: ReportDefinition, infos: ColumnInfo[], locked: Set<number>, fixedKeys: Set<string>): ColumnMatch[] {
	const candidates: Candidate[] = [];
	for (const field of def.fields) {
		if (fixedKeys.has(field.key)) continue;
		for (const info of infos) {
			if (locked.has(info.index)) continue;
			const header = sheet.headers[info.index] ?? '';
			const s = scoreName(header, field);
			if (s.confidence <= 0) continue;
			// A column with no values at all (e.g. Payment Date before anything is paid) has no type to check: match it by name.
			const fit = info.nonBlank === 0 ? 1 : info.fit[field.type];
			if (fit < MIN_TYPE_FIT) continue;
			candidates.push({ field, column: info.index, header, confidence: s.confidence, method: s.method, typeFit: fit });
		}
	}
	candidates.sort((a, b) => b.confidence - a.confidence || a.column - b.column);

	const usedColumns = new Set<number>(locked);
	const chosen = new Map<string, Candidate>();
	for (const c of candidates) {
		if (chosen.has(c.field.key) || usedColumns.has(c.column)) continue;
		chosen.set(c.field.key, c);
		usedColumns.add(c.column);
	}

	const out: ColumnMatch[] = [];
	for (const field of def.fields) {
		if (fixedKeys.has(field.key)) continue;
		const c = chosen.get(field.key);
		const alts = candidates
			.filter((x) => x.field.key === field.key && (!c || x.column !== c.column))
			.map((x) => ({ column: x.column, header: x.header, confidence: x.confidence }));
		// Ambiguous: another unused-by-others column fits about as well.
		const rival = c ? alts.find((a) => a.confidence >= c.confidence - AMBIGUITY_MARGIN && a.confidence >= 0.6 && !usedColumns.has(a.column)) : undefined;
		out.push({
			field: field.key,
			label: field.label,
			required: field.policy === 'required',
			column: c ? c.column : null,
			header: c ? c.header : '',
			confidence: c ? (rival ? Math.min(c.confidence, AMBIGUOUS_CONFIDENCE_CAP) : c.confidence) : 0,
			method: c ? c.method : 'none',
			typeFit: c ? c.typeFit : 0,
			alternatives: alts,
			ambiguous: Boolean(rival)
		});
	}
	return out;
}

/**
* Score one sheet against one report definition. `overrides` are the user's
* corrections; a field they set is taken as given (and still checked for type).
*/
export function detectReport(sheet: SheetData, def: ReportDefinition, options: DetectOptions = {}): DetectionResult {
	const thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
	const overrides = options.overrides ?? {};
	const infos = sheet.headers.map((_, i) => columnFit(sheet, i));
	const warnings: string[] = [];
	const evidence: string[] = [];

	// User overrides first: they claim their columns.
	const fixedKeys = new Set(Object.keys(overrides).filter((k) => def.fields.some((f) => f.key === k)));
	const locked = new Set<number>();
	const userMatches: ColumnMatch[] = [];
	for (const key of fixedKeys) {
		const field = def.fields.find((f) => f.key === key)!;
		const col = overrides[key];
		if (col === null || col === undefined || col < 0 || col >= sheet.headers.length) {
			userMatches.push({ field: key, label: field.label, required: field.policy === 'required', column: null, header: '', confidence: 0, method: 'none', typeFit: 0, alternatives: [], ambiguous: false });
			continue;
		}
		locked.add(col);
		const fit = infos[col].fit[field.type];
		if (fit < MIN_TYPE_FIT) warnings.push("'" + sheet.headers[col] + "' was chosen for " + field.label + ', but only ' + Math.round(fit * 100) + '% of its values read as ' + field.type + 's.');
		userMatches.push({ field: key, label: field.label, required: field.policy === 'required', column: col, header: sheet.headers[col], confidence: 1, method: 'user', typeFit: fit, alternatives: [], ambiguous: false });
	}

	const auto = autoMap(sheet, def, infos, locked, fixedKeys);
	const byKey = new Map([...userMatches, ...auto].map((m) => [m.field, m]));
	const matches = def.fields.map((f) => byKey.get(f.key)!);
	const mapping: Mapping = {};
	for (const m of matches) mapping[m.field] = m.column;

	// Column score
	let got = 0;
	let total = 0;
	for (const f of def.fields) {
		const m = byKey.get(f.key)!;
		total += fieldWeight(f);
		got += fieldWeight(f) * m.confidence * (m.column === null ? 0 : Math.min(1, m.typeFit / 0.9));
	}
	let score = total === 0 ? 0 : (100 * got) / total;

	const matched = matches.filter((m) => m.column !== null);
	const missingRequired = matches.filter((m) => m.required && m.column === null);
	evidence.push('Found a column for ' + matched.length + ' of ' + matches.length + ' fields.');
	if (missingRequired.length === 0) evidence.push('All required fields have a column.');
	for (const m of matches) {
		if (m.ambiguous) warnings.push(m.label + ': more than one column fits (' + [m.header, ...m.alternatives.slice(0, 2).map((a) => a.header)].map((h) => "'" + h + "'").join(', ') + '). Please confirm the choice.');
	}

	// Rows
	const quality = classifyRows(sheet, def.fields, mapping);
	const considered = quality.valid.length + quality.excluded.length;
	if (quality.valid.length === 0) {
		warnings.push('No usable rows were found with this mapping.');
		score = Math.min(score, 40);
	} else if (considered > 0 && quality.excluded.length / considered > 0.5) {
		score -= HIGH_EXCLUSION_PENALTY;
		warnings.push('More than half of the rows were excluded (' + quality.excluded.length + ' of ' + considered + ').');
	}

	// Relationships
	const mapped = (key: string) => mapping[key] !== null && mapping[key] !== undefined;
	const relationships: RelationshipResult[] = def.relationships.map((rel) => {
		let tested = 0;
		let agreed = 0;
		for (const row of quality.valid) {
			const r = rel.test(row.values, mapped);
			if (r === null) continue;
			tested++;
			if (r) agreed++;
		}
		return { id: rel.id, description: rel.description, tested, agreed };
	});
	for (const r of relationships) {
		if (r.tested === 0) continue;
		const ratio = r.agreed / r.tested;
		if (ratio >= 0.9) {
			score += RELATIONSHIP_BONUS;
			evidence.push(r.description + ': holds on ' + r.agreed + ' of ' + r.tested + ' rows.');
		} else if (ratio < 0.5) {
			score -= RELATIONSHIP_PENALTY;
			warnings.push(r.description + ': holds on only ' + r.agreed + ' of ' + r.tested + ' rows.');
		} else {
			evidence.push(r.description + ': holds on ' + r.agreed + ' of ' + r.tested + ' rows.');
			warnings.push(r.description + ': does not hold on ' + (r.tested - r.agreed) + ' of ' + r.tested + ' rows.');
		}
	}

	// Sheet name
	const sheetNorm = ' ' + normalizeName(sheet.name) + ' ';
	if (def.sheetNameHints.some((h) => sheetNorm.includes(normalizeName(h)))) {
		score += SHEET_NAME_BONUS;
		evidence.push("The sheet name '" + sheet.name + "' fits this report.");
	}

	// Words that point at a different report
	let conflicts = 0;
	const conflictHits: string[] = [];
	for (const header of sheet.headers) {
		const hTokens = tokens(normalizeName(header));
		const hit = def.conflictingTerms.find((t) => hTokens.includes(t));
		if (hit) {
			conflicts++;
			conflictHits.push(header);
		}
	}
	if (conflicts > 0) {
		score -= Math.min(CONFLICT_PENALTY_MAX, conflicts * CONFLICT_PENALTY);
		warnings.push('Some headers point to a different kind of report: ' + conflictHits.map((h) => "'" + h + "'").join(', ') + '.');
	}

	if (missingRequired.length > 0) {
		score = Math.min(score, REQUIRED_MISSING_CAP);
		warnings.push('No column was found for: ' + missingRequired.map((m) => m.label).join(', ') + '.');
	}

	const finalScore = Math.round(Math.max(0, Math.min(100, score)));
	return {
		reportId: def.id,
		title: def.title,
		sheetIndex: sheet.index,
		sheetName: sheet.name,
		score: finalScore,
		status: statusFor(finalScore, thresholds),
		mapping,
		matches,
		columns: infos,
		relationships,
		evidence,
		warnings,
		quality
	};
}

/** Score every sheet against every definition; best first. Sheets are scored independently (V1). */
export function detectWorkbook(
	workbook: WorkbookData,
	definitions: ReportDefinition[],
	options: DetectOptions = {}
): DetectionResult[] {
	const results: DetectionResult[] = [];
	for (const sheet of workbook.sheets) {
		for (const def of definitions) results.push(detectReport(sheet, def, options));
	}
	return results.sort((a, b) => b.score - a.score || a.sheetIndex - b.sheetIndex);
}