/**
* src/lib/report/auto/sheet-data.ts - read every worksheet of a workbook with
* TRUE spreadsheet row numbers and typed cells.
*
* The Automated Report Generator needs the original row number of every row
* (to say "row 16 was excluded because ..."), so it cannot use the existing
* sheet_to_json path, which drops blank rows and shifts numbering. Cells are
* read by address instead.
*
* A cell is one of: blank, number, date, text, boolean or error. Nothing is
* ever coerced to zero here: a blank stays blank, an error stays an error.
* Each sheet is returned on its own (V1 processes sheets independently), and
* the workbook keeps a stable sheet index so cross-sheet relationships can be
* added later without changing this shape.
*/

export type CellKind = 'blank' | 'number' | 'date' | 'text' | 'boolean' | 'error';

export interface TypedCell {
	kind: CellKind;
	/** The number, or the date as epoch ms; null for every other kind. */
	num: number | null;
	/** Text as the sheet shows it (formatted text when known). */
	text: string;
	/** True when the cell holds a formula (the stored result is still used). */
	hasFormula: boolean;
	/** The formula source, when there is one (without the leading =). */
	formula: string | null;
}

export interface SheetRow {
	/** 1-based row number exactly as in the spreadsheet. */
	rowNumber: number;
	/** One cell per column, aligned with SheetData.headers. */
	cells: TypedCell[];
}

export interface SheetData {
	/** Position of the sheet in the workbook (0-based). */
	index: number;
	name: string;
	/** Header text per column (a blank header is the empty string). */
	headers: string[];
	/** 1-based spreadsheet row number of the header row. */
	headerRow: number;
	/** Data rows after the header, blank rows removed, true row numbers kept. */
	rows: SheetRow[];
}

export interface WorkbookData {
	sheets: SheetData[];
}

/** The slice of a SheetJS cell this module reads. */
interface RawCell {
	t?: string;
	v?: unknown;
	w?: string;
	z?: string;
	f?: string;
}

type XlsxModule = typeof import('xlsx');

const BLANK: TypedCell = Object.freeze({ kind: 'blank', num: null, text: '', hasFormula: false, formula: null }) as TypedCell;

/** Date-like number formats: has a y/m/d token outside quotes and no digit placeholder. */
export function isDateFormatCode(z: string | undefined): boolean {
	if (!z || z === 'General') return false;
	const stripped = z.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
	return /[ymdhs]/i.test(stripped) && !/[#0?]/.test(stripped);
}

/** Convert one SheetJS cell into a TypedCell. */
export function typeCell(cell: RawCell | undefined, csv = false): TypedCell {
	if (!cell || cell.v === undefined || cell.v === null) {
		// A formula with no stored result is an error, not an empty cell.
		if (cell && cell.f) {
			return { kind: 'error', num: null, text: cell.w ?? '', hasFormula: true, formula: cell.f };
		}
		return BLANK;
	}
	const hasFormula = typeof cell.f === 'string' && cell.f !== '';
	const formula = hasFormula ? (cell.f as string) : null;
	if (cell.t === 'e') {
		return { kind: 'error', num: null, text: cell.w ?? String(cell.v), hasFormula, formula };
	}
	if (cell.v instanceof Date) {
		const ms = cell.v.getTime();
		return Number.isNaN(ms)
			? { kind: 'error', num: null, text: cell.w ?? '', hasFormula, formula }
			: { kind: 'date', num: ms, text: cell.w ?? cell.v.toISOString().slice(0, 10), hasFormula, formula };
	}
	if (typeof cell.v === 'number') {
		if (!Number.isFinite(cell.v)) return { kind: 'error', num: null, text: cell.w ?? String(cell.v), hasFormula, formula };
		if (isDateFormatCode(cell.z)) {
			// A date stored as a serial number: convert (1900 date system, Excel leap-year quirk included).
			return { kind: 'date', num: excelSerialToMs(cell.v), text: cell.w ?? String(cell.v), hasFormula, formula };
		}
		return { kind: 'number', num: cell.v, text: cell.w ?? String(cell.v), hasFormula, formula };
	}
	if (typeof cell.v === 'boolean') {
		return { kind: 'boolean', num: null, text: cell.w ?? String(cell.v), hasFormula, formula };
	}
	const text = cell.w ?? String(cell.v);
	if (text.trim() === '') return { ...BLANK, hasFormula, formula };
	if (csv) {
		// CSV cells are all text and carry no formats: read clean dates and numbers as such.
		const d = parseIsoDateText(text);
		if (d !== null) return { kind: 'date', num: d, text, hasFormula, formula };
		const n = parseNumberText(text);
		if (n !== null) return { kind: 'number', num: n, text, hasFormula, formula };
	}
	return { kind: 'text', num: null, text, hasFormula, formula };
}

/** Excel serial date (1900 system) to epoch milliseconds (UTC). */
export function excelSerialToMs(serial: number): number {
	// Serial 25569 is 1970-01-01. Excel wrongly treats 1900 as a leap year, which only matters before 1900-03-01.
	return Math.round((serial - 25569) * 86400 * 1000);
}

/** Plain `YYYY-MM-DD` (or `YYYY/MM/DD`) text to epoch ms (UTC), else null. */
export function parseIsoDateText(text: string): number | null {
	const m = /^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s*$/.exec(text);
	if (!m) return null;
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const ms = Date.UTC(y, mo - 1, d);
	const check = new Date(ms);
	if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
	return ms;
}

/** Number stored as text ("$1,234.50", "12%", "(45.00)"), else null. Blank and words give null. */
export function parseNumberText(text: string): number | null {
	let t = text.trim();
	if (t === '') return null;
	let negative = false;
	if (/^\(.*\)$/.test(t)) {
		negative = true;
		t = t.slice(1, -1);
	}
	t = t.replace(/^[A-Za-z$\u20AC\u00A3\u00A5]+\s*/, '').replace(/[,\s]/g, '');
	let pct = false;
	if (t.endsWith('%')) {
		pct = true;
		t = t.slice(0, -1);
	}
	if (t.startsWith('-')) {
		negative = !negative;
		t = t.slice(1);
	}
	if (!/^\d+(\.\d+)?$|^\.\d+$/.test(t)) return null;
	let n = Number(t);
	if (pct) n /= 100;
	return negative ? -n : n;
}

function headerText(cell: RawCell | undefined): string {
	if (!cell || cell.v === undefined || cell.v === null) return '';
	return String(cell.w ?? cell.v).replace(/\s+/g, ' ').trim();
}

/** Pick the header row: the first row with at least two text cells, within the first 20 rows. */
function findHeaderRow(ws: Record<string, RawCell>, XLSX: XlsxModule, startRow: number, endRow: number, startCol: number, endCol: number): number {
	for (let r = startRow; r <= Math.min(endRow, startRow + 19); r++) {
		let textCells = 0;
		for (let c = startCol; c <= endCol; c++) {
			const cell = ws[XLSX.utils.encode_cell({ r, c })];
			if (cell && cell.t === 's' && String(cell.v).trim() !== '') textCells++;
		}
		if (textCells >= 2) return r;
	}
	return startRow;
}

/** An .xlsx is a zip ("PK") and an old .xls is an OLE file; anything else is read as delimited text. */
export function looksLikeCsv(bytes: Uint8Array): boolean {
	const zip = bytes.length > 1 && bytes[0] === 0x50 && bytes[1] === 0x4b;
	const ole = bytes.length > 3 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
	return !zip && !ole;
}

/**
* Read all worksheets of a workbook file. `xlsx` is passed in so callers
* control how it is loaded (dynamic import in the worker, static in tests).
* Handles .xlsx and .csv bytes (a CSV is one sheet named "Sheet1").
*/
export function readWorkbookData(XLSX: XlsxModule, bytes: ArrayBuffer | Uint8Array): WorkbookData {
	const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	const csv = looksLikeCsv(view);
	// Dates are read as the serial numbers the file stores (with their number format) and converted in UTC
	// by this module. SheetJS's cellDates option converts through the machine's local time zone, which shifts dates.
	const wb = XLSX.read(view, {
		type: 'array',
		cellDates: false,
		cellNF: true,
		cellFormula: true,
		raw: csv
	});
	const sheets: SheetData[] = [];
	wb.SheetNames.forEach((name, index) => {
		const ws = wb.Sheets[name] as unknown as Record<string, RawCell> & { '!ref'?: string };
		const ref = ws['!ref'] as string | undefined;
		if (!ref) {
			sheets.push({ index, name, headers: [], headerRow: 1, rows: [] });
			return;
		}
		const range = XLSX.utils.decode_range(ref);
		const hr = findHeaderRow(ws, XLSX, range.s.r, range.e.r, range.s.c, range.e.c);
		const headers: string[] = [];
		for (let c = range.s.c; c <= range.e.c; c++) headers.push(headerText(ws[XLSX.utils.encode_cell({ r: hr, c })]));
		const rows: SheetRow[] = [];
		for (let r = hr + 1; r <= range.e.r; r++) {
			const cells: TypedCell[] = [];
			let any = false;
			for (let c = range.s.c; c <= range.e.c; c++) {
				const t = typeCell(ws[XLSX.utils.encode_cell({ r, c })], csv);
				if (t.kind !== 'blank') any = true;
				cells.push(t);
			}
			if (any) rows.push({ rowNumber: r + 1, cells });
		}
		sheets.push({ index, name, headers, headerRow: hr + 1, rows });
	});
	return { sheets };
}