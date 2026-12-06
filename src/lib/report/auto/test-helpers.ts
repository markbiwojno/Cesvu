import * as XLSX from 'xlsx';

/** Dates become Excel serial numbers with a date format (as a real file stores them): no time zone is involved. */
function toSheet(aoa: unknown[][]): XLSX.WorkSheet {
	const dateCells: string[] = [];
	const rows = aoa.map((row, r) =>
		row.map((v, c) => {
			if (v instanceof Date) {
				dateCells.push(XLSX.utils.encode_cell({ r, c }));
				return v.getTime() / 86400000 + 25569;
			}
			return v;
		})
	);
	const ws = XLSX.utils.aoa_to_sheet(rows);
	for (const addr of dateCells) ws[addr].z = 'yyyy-mm-dd';
	return ws;
}

function write(wb: XLSX.WorkBook): Uint8Array {
	return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
}

/** Build an .xlsx in memory from rows; `tweak` can overwrite raw cells (errors, formulas, formats). Test helper only. */
export function book(aoa: unknown[][], tweak?: (ws: XLSX.WorkSheet) => void, name = 'Sheet1'): Uint8Array {
	const ws = toSheet(aoa);
	tweak?.(ws);
	const wb = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(wb, ws, name);
	return write(wb);
}

/** Build an .xlsx with several named sheets. Test helper only. */
export function books(sheets: Array<{ name: string; aoa: unknown[][] }>): Uint8Array {
	const wb = XLSX.utils.book_new();
	for (const s of sheets) XLSX.utils.book_append_sheet(wb, toSheet(s.aoa), s.name);
	return write(wb);
}

/**
* Tests read a report's calculation through this accessor. The preview carries it as one
* generic `result`; the caller says which report it expects, and the type follows.
*/
export function resultOf<R>(preview: { result?: unknown }): R {
	if (preview.result === undefined) throw new Error('The preview has no calculation result (the report was not usable)');
	return preview.result as R;
}
