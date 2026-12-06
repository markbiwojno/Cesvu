/**
* src/lib/report/auto/auto-worker.ts - Web Worker for the Automated Report
* Generator. Keeps the parsed workbook between requests so changing a column
* mapping or a setting re-analyses without re-reading the file, and keeps the
* heavy work off the page. Message shape: { id, type, payload } in,
* { id, ok, result | message } out.
*/

import { AutoService } from './auto-service.js';
import notoRegularUrl from '../fonts/NotoSans-Regular.ttf?url';
import notoBoldUrl from '../fonts/NotoSans-Bold.ttf?url';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const copy = bytes.slice();
	const digest = await crypto.subtle.digest('SHA-256', copy.buffer as ArrayBuffer);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function fetchFontBytes(url: string): Promise<ArrayBuffer> {
	const res = await fetch(url);
	if (!res.ok) throw new Error('Could not load the report font (' + res.status + ')');
	return res.arrayBuffer();
}

let service: AutoService | null = null;
let fonts: { regular: ArrayBuffer; bold: ArrayBuffer } | null = null;

type Msg = { id: string; type: 'load' | 'analyze' | 'generate'; payload: any };

self.onmessage = async (event: MessageEvent<Msg>) => {
	const { id, type, payload } = event.data;
	const reply = (m: object, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage({ id, ...m }, transfer);
	try {
		if (type === 'load') {
			service = new AutoService(await import('xlsx'), sha256Hex);
			reply({ ok: true, result: await service.load(payload.bytes) });
		} else if (!service) {
			throw new Error('No workbook is loaded');
		} else if (type === 'analyze') {
			reply({ ok: true, result: service.analyze(payload.items ?? null, payload.settings, payload.thresholds) });
		} else if (type === 'generate') {
			fonts ??= { regular: await fetchFontBytes(notoRegularUrl), bold: await fetchFontBytes(notoBoldUrl) };
			const out = await service.generate(payload.item, payload.settings, fonts, payload.thresholds);
			reply({ ok: true, result: out }, [out.pdfBytes.buffer as ArrayBuffer]);
		}
	} catch (err) {
		reply({ ok: false, message: err instanceof Error ? err.message : String(err) });
	}
};