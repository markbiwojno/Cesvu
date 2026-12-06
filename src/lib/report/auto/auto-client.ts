/**
* src/lib/report/auto/auto-client.ts - main-thread handle on auto-worker.ts.
* One worker per open panel; request() resolves with the worker's reply.
*/

import { newId } from '$lib/utils/id.js';
import type { AnalyzeItem, GenerateItem, GenerateOutcome, LoadResult, UiPreview } from './auto-service.js';
import type { ReportSettings } from './layout-common.js';
import type { Thresholds } from './detect.js';

export interface AutoClient {
	load(bytes: Uint8Array | ArrayBuffer): Promise<LoadResult>;
	analyze(items: AnalyzeItem[] | null, settings: Partial<ReportSettings>, thresholds?: Thresholds): Promise<UiPreview[]>;
	generate(item: GenerateItem, settings: Partial<ReportSettings>, thresholds?: Thresholds): Promise<GenerateOutcome>;
	dispose(): void;
}

export function createAutoClient(): AutoClient {
	const worker = new Worker(new URL('./auto-worker.ts', import.meta.url), { type: 'module' });
	const pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();
	worker.onmessage = (event: MessageEvent) => {
		const msg = event.data as { id: string; ok: boolean; result?: unknown; message?: string };
		const p = pending.get(msg.id);
		if (!p) return;
		pending.delete(msg.id);
		if (msg.ok) p.resolve(msg.result);
		else p.reject(new Error(msg.message ?? 'The report worker failed'));
	};
	worker.onerror = (e) => {
		for (const p of pending.values()) p.reject(new Error(e.message ?? 'The report worker crashed'));
		pending.clear();
	};
	const request = <T>(type: string, payload: unknown, transfer: Transferable[] = []) =>
		new Promise<T>((resolve, reject) => {
			const id = newId('auto');
			pending.set(id, { resolve, reject });
			worker.postMessage({ id, type, payload }, transfer);
		});
	return {
		load: (bytes) => {
			const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes.slice(0));
			return request<LoadResult>('load', { bytes: copy }, [copy.buffer as ArrayBuffer]);
		},
		analyze: (items, settings, thresholds) => request<UiPreview[]>('analyze', { items, settings, thresholds }),
		generate: (item, settings, thresholds) => request<GenerateOutcome>('generate', { item, settings, thresholds }),
		dispose: () => {
			worker.terminate();
			for (const p of pending.values()) p.reject(new Error('Cancelled'));
			pending.clear();
		}
	};
}