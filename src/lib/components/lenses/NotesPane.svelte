<script lang="ts">
	/**
	 * NotesPane.svelte — the right-hand pane for the contract lens, AND the
	 * right-hand pane for the CSV/XLSX workbench when a cell-level note
	 * exists.
	 *
	 * Renders the user's notes as a list of editable, chat-style bubbles. Each
	 * bubble shows the author + timestamp, the note body, and edit/delete
	 * actions. Notes are anchored to either:
	 *   - a character offset in the contract text (prose) — created from a
	 *     pin drop in ClauseHighlighter
	 *   - a { sheet, column, rowIndex } cell coordinate (cell) — created from
	 *     the right-click "Add note" in the spreadsheet viewers
	 *
	 * The bubble UI is identical for both anchor kinds — only the chip
	 * rendered in the header differs (prose: a short text excerpt; cell:
	 * "Sheet1 · LicenseNo · row 42" with column-tinted color). Clicking a
	 * bubble asks the right viewer to scroll/flash the matching pin: prose
	 * uses `workspace.requestScrollToNote(id)` (consumed by the contract
	 * viewer), cell uses `workspace.requestScrollToCell(sheet, column,
	 * rowIndex)` (consumed by the active tabular viewer).
	 *
	 * Cross-pane coordination (via the workspace store, never direct imports):
	 *   - workspace.focusNoteId  → when set, scroll to that note's bubble and
	 *     focus its textarea (a pin was just dropped or clicked). Consumed here.
	 *
	 * No LLM. No model download. Pure local note-taking.
	 */
	import { workspace } from '$lib/stores/workspace.svelte.js';
	import { notesStore, type Note } from '$lib/stores/notesStore.svelte.js';
	import NotesAsPopover from './NotesAsPopover.svelte';
	import NotesSearchPopover from './NotesSearchPopover.svelte';
	import { describeRange, describeRows } from '$lib/stores/note-range.js';
	import { notePalette, swatchOptions } from '$lib/stores/note-colors.js';
	import { sheetToRevealForNote } from '$lib/stores/note-sheet-jump.js';
	import { arrangeNotes, sameAuthor, topLevelNumbers } from '$lib/stores/note-replies.js';
	import { historyRows } from '$lib/stores/note-history.js';
	import NotesViewPopover from './NotesViewPopover.svelte';
	import { notesInView, parseNoteView, type NoteView } from '$lib/stores/note-views.js';
	import { NOTE_VIEW_LABELS } from '$lib/stores/note-views.js';

	/**
	 * True when the active file is a PDF — the only file type where the
	 * contract and document lenses place a prose note's pin with different
	 * precision (ClauseHighlighter: exact DOM offset; PdfViewer: approximate
	 * proportional offset). Drives the accuracy indicator below.
	 */
	const isPdf = $derived(workspace.file?.type === 'pdf');

	/** id → textarea, so focusNoteId can focus the right editor. */
	let editors = $state<Record<string, HTMLTextAreaElement>>({});
	let listEl = $state<HTMLDivElement | null>(null);
	/** Id of the note whose reply box is open (one at a time), or null. */
	let replyingToId = $state<string | null>(null);
	let replyBody = $state('');

	/** Anchor rect of the open "Notes as" popup (name + default colour); null when closed. */
	let notesAsAnchor = $state<{ left: number; top: number; bottom: number } | null>(null);

	/** Pane number of each top-level note, in creation order. Replies have no number of their own. */
	const topNumber = $derived(topLevelNumbers(notesStore.notes));
	/** How many replies deep a note sits (0 = top-level), so nested replies indent further. */
	function replyDepth(note: Note): number {
		let depth = 0;
		let parentId = note.replyTo;
		const byId = new Map(notesStore.notes.map((n) => [n.id, n] as const));
		while (parentId && depth < 50) {
			depth++;
			parentId = byId.get(parentId)?.replyTo;
		}
		return depth;
	}
	/** Which notes the list shows. Default is unresolved and resolved; hidden notes only in the Hidden view. */
	let noteView = $state<NoteView>(parseNoteView(readStoredNoteView()));

	function readStoredNoteView(): string | null {
		try {
			return localStorage.getItem('cesvu:noteView');
		} catch {
			return null;
		}
	}

	function pickNoteView(view: NoteView) {
		noteView = view;
		try {
			localStorage.setItem('cesvu:noteView', view);
		} catch {
			// localStorage unavailable - the choice still applies for this session.
		}
		viewClosedAt = 0;
		viewAnchor = null;
	}

	/** Bubbles in the order chosen in the header, limited to the selected view. */
	const displayNotes = $derived(arrangeNotes(notesInView(notesStore.allNotes, noteView), notesStore.getNoteSort()));
	/** Notes counted by the total badge: the default view, which excludes hidden notes. */
	const viewCount = $derived(notesInView(notesStore.allNotes, 'default').length);

	/** Anchor rect of the open view dropdown (chevron); null when closed. */
	let viewAnchor = $state<{ left: number; top: number; bottom: number } | null>(null);
	let viewClosedAt = 0;

	function closeView() {
		viewAnchor = null;
		viewClosedAt = Date.now();
	}

	function openView(e: MouseEvent) {
		if (Date.now() - viewClosedAt < 250) return;
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		viewAnchor = { left: r.left, top: r.top, bottom: r.bottom };
	}

	let notesAsClosedAt = 0;

	function closeNotesAs() {
		notesAsAnchor = null;
		notesAsClosedAt = Date.now();
	}

	function openNotesAs(e: MouseEvent) {
		// Pressing the chip while the popup is open closes it (outside press); don't reopen on the click.
		if (Date.now() - notesAsClosedAt < 250) return;
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		notesAsAnchor = { left: r.left, top: r.top, bottom: r.bottom };
	}

	/** Anchor rect of the open note search dropdown (magnifier); null when closed. */
	let searchAnchor = $state<{ left: number; top: number; bottom: number } | null>(null);
	let searchClosedAt = 0;

	function closeSearch() {
		searchAnchor = null;
		searchClosedAt = Date.now();
	}

	function openSearch(e: MouseEvent) {
		// Same guard as the Notes-as chip: an outside press that closed the dropdown must not reopen it.
		if (Date.now() - searchClosedAt < 250) return;
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		searchAnchor = { left: r.left, top: r.top, bottom: r.bottom };
	}

	/** Jump to a search result: same as clicking its bubble, then focus its editor. */
	function pickSearchResult(note: Note) {
		closeSearch();
		onBubbleClick(note);
		const ta = editors[note.id];
		if (ta) {
			ta.scrollIntoView({ behavior: 'smooth', block: 'center' });
			ta.focus();
		}
	}


	function formatTime(ms: number): string {
		const d = new Date(ms);
		const today = new Date();
		const sameDay =
			d.getFullYear() === today.getFullYear() &&
			d.getMonth() === today.getMonth() &&
			d.getDate() === today.getDate();
		const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
		return sameDay ? time : `${d.toLocaleDateString()} ${time}`;
	}

	/** Edit the note body (persists on every keystroke — cheap, IDB is async). */
	function onInput(id: string, value: string) {
		notesStore.updateNote(id, value);
	}

	function onHide(id: string) {
		notesStore.hideNote(id);
	}

	/** Permanently delete a hidden note: its text and history are removed from the file. */
	function onDeletePermanently(id: string) {
		if (!window.confirm('Permanently delete this note? Its text and history are removed and cannot be recovered.')) return;
		notesStore.removeNote(id);
	}

	/** Open the reply box under a note. The reply posts under the stored display name. */
	function openReply(note: Note) {
		replyingToId = note.id;
		replyBody = '';
	}

	function cancelReply() {
		replyingToId = null;
	}

	function postReply(parent: Note) {
		if (!replyBody.trim()) return;
		notesStore.addReply(parent.id, replyBody.trim());
		replyingToId = null;
	}

	/**
	 * Render the anchor chip for a note. The same NotesPane bubble hosts
	 * both prose and cell notes; the chip is the ONLY visual difference.
	 *
	 *   prose: "Clause 3: Termination…" (text excerpt, fallback to a 32-char
	 *          slice of the document around the offset)
	 *   cell:  "Sheet1 · LicenseNo · row 42" (column-tinted chip)
	 *   column-level (rowIndex = -1): "Sheet1 · LicenseNo" (the whole column)
	 */
	function anchorChip(note: Note): { kind: 'prose' | 'cell' | 'range' | 'row'; text: string; column: string | null } {
		if (note.anchor.kind === 'cell') {
			const col = note.anchor.column;
			const row = note.anchor.rowIndex;
			return {
				kind: 'cell',
				text:
					row === -1
						? `${note.anchor.sheet || '(no sheet)'} · ${col}`
						: `${note.anchor.sheet || '(no sheet)'} · ${col} · row ${row + 1}`,
				column: col
			};
		}
		if (note.anchor.kind === 'range') {
			const first = note.anchor.cols[0]?.column ?? null;
			return { kind: 'range', text: `${note.anchor.sheet || '(no sheet)'} · ${describeRange(note.anchor)}`, column: first };
		}
		if (note.anchor.kind === 'row') {
			return { kind: 'row', text: `${note.anchor.sheet || '(no sheet)'} \u00b7 ${describeRows(note.anchor)}`, column: null };
		}
		// prose — produce a short text excerpt. The contract viewer's pin
		// rendering already knows the surrounding text; here we just show
		// "Clause N" as a positional hint. The user can click the bubble
		// to scroll to it and read the actual text in the document.
		return { kind: 'prose', text: `Clause at offset ${note.anchor.offset}`, column: null };
	}

	/**
	 * Clicking a bubble asks the active viewer to scroll/flash the matching
	 * pin. The dispatch is anchor-aware:
	 *
	 *   - cell → workspace.requestScrollToCell(sheet, column, rowIndex)
	 *   - prose → workspace.requestScrollToNote(id) (the contract viewer
	 *     resolves id → offset internally)
	 */
	function onBubbleClick(note: Note) {
		// Open the note's sheet first. The viewer ignores jump requests for other sheets,
		// so the request below is only picked up once that sheet is showing.
		const target = sheetToRevealForNote(note.anchor, workspace.activeSheet);
		if (target) workspace.setActiveSheet(target);
		if (note.anchor.kind === 'cell') {
			workspace.requestScrollToCell(
				note.anchor.sheet,
				note.anchor.column,
				note.anchor.rowIndex
			);
		} else if (note.anchor.kind === 'range') {
			// The viewer selects every covered cell AND filters to the rows the note touches, so the
			// first covered row is already at the top - no scroll request (it would clear the filter).
			workspace.requestSelectRange(note.anchor);
		} else if (note.anchor.kind === 'row') {
			// Whole-row note: the viewer flashes its rows, shows just them and selects the first.
			workspace.requestSelectRows(note.anchor);
		} else {
			workspace.requestScrollToNote(note.id);
		}
	}

	/**
	 * Consume the focus-note signal: scroll the matching bubble into view and
	 * focus its textarea so the user can type immediately after dropping a pin.
	 * PULL pattern — cleared right after consuming so it never re-fires.
	 */
	$effect(() => {
		const id = workspace.focusNoteId;
		if (!id) return;
		// Defer one tick so the bubble is in the DOM (note was just added).
		queueMicrotask(() => {
			const ta = editors[id];
			if (ta) {
				ta.scrollIntoView({ behavior: 'smooth', block: 'center' });
				ta.focus();
			}
			workspace.clearFocusNote();
		});
	});
</script>

<div class="flex flex-col h-full bg-surface dark:bg-slate-950">
	<!-- Header -->
	<div class="flex-shrink-0 flex items-center justify-between px-4 py-2.5 border-b border-gray-200 dark:border-slate-800">
		<div class="flex items-center gap-2">
			<span class="text-sm">📝</span>
			<h2 class="text-sm font-semibold text-gray-800 dark:text-gray-200">Notes</h2>
			{#if notesStore.count > 0}
				<span class="text-[10px] px-1.5 py-0.5 rounded-full bg-gray-200 dark:bg-slate-800 text-gray-600 dark:text-gray-400">
					{viewCount}
				</span>
			{/if}
			<button
				type="button"
				onclick={openView}
				class="text-[10px] leading-none text-gray-400 hover:text-gray-600 dark:text-gray-600 dark:hover:text-gray-400 transition-colors"
				title="Choose which notes to show: {NOTE_VIEW_LABELS[noteView]}"
				aria-label="Choose which notes to show"
				aria-haspopup="dialog"
				aria-expanded={viewAnchor !== null}
			>▾</button>
		</div>
		<div class="flex items-center gap-2">
			<button
				type="button"
				onclick={openSearch}
				class="text-[10px] leading-none text-gray-400 hover:text-gray-600 dark:text-gray-600 dark:hover:text-gray-400 transition-colors"
				title="Search unresolved notes"
				aria-label="Search unresolved notes"
				aria-haspopup="dialog"
				aria-expanded={searchAnchor !== null}
			>🔍</button>
			<button
				onclick={openNotesAs}
				class="text-[10px] text-gray-400 hover:text-gray-600 dark:text-gray-600 dark:hover:text-gray-400 transition-colors"
				title="Set the name and color for your new notes"
				aria-haspopup="dialog"
				aria-expanded={notesAsAnchor !== null}
			>
				Notes as: <span class="text-gray-600 dark:text-gray-400 font-medium">{notesStore.getStoredAuthorName()}</span> ✎
			</button>
		</div>
		{#if viewAnchor}
			<NotesViewPopover view={noteView} anchor={viewAnchor} onpick={pickNoteView} onclose={closeView} />
		{/if}
		{#if notesAsAnchor}
			<NotesAsPopover
				name={notesStore.getStoredAuthorName()}
				color={notesStore.getDefaultNoteColor()}
				sort={notesStore.getNoteSort()}
				onsort={(s) => notesStore.setNoteSort(s)}
				anchor={notesAsAnchor}
				onname={(n) => notesStore.setStoredAuthorName(n)}
				onpick={(c) => notesStore.setDefaultNoteColor(c)}
				onclose={closeNotesAs}
			/>
		{/if}
		{#if searchAnchor}
			<NotesSearchPopover
				notes={notesStore.notes}
				numbers={topNumber}
				anchor={searchAnchor}
				onpick={pickSearchResult}
				onclose={closeSearch}
			/>
		{/if}
	</div>

	<!-- Mode: Own notes (default) lets you change only your own notes' text. Edit others lets you change any note's text. -->
	<div class="flex-shrink-0 flex items-center justify-between gap-2 px-4 py-1.5 border-b border-gray-200 dark:border-slate-800">
		<div role="group" aria-label="Note editing mode" class="inline-flex rounded-md border border-gray-300 dark:border-slate-700 overflow-hidden text-[11px]">
			<button
				type="button"
				onclick={() => notesStore.setEditMode('annotate')}
				aria-pressed={notesStore.getEditMode() === 'annotate'}
				class="px-2 py-0.5 transition-colors {notesStore.getEditMode() === 'annotate' ? 'bg-gray-800 text-white dark:bg-gray-200 dark:text-gray-900' : 'text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-slate-800'}"
				title="Only your own notes can be changed"
			>Own notes</button>
			<button
				type="button"
				onclick={() => notesStore.setEditMode('edit')}
				aria-pressed={notesStore.getEditMode() === 'edit'}
				class="px-2 py-0.5 transition-colors {notesStore.getEditMode() === 'edit' ? 'bg-amber-500 text-white' : 'text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-slate-800'}"
				title="Any note's text can be changed. Its author does not change."
			>Edit others</button>
		</div>
	</div>

	<!-- Body -->
	<div bind:this={listEl} class="flex-1 overflow-y-auto p-4 space-y-3 min-h-0">
		{#if displayNotes.length === 0 && noteView !== 'default'}
			<!-- Empty state for a filtered view -->
			<div class="h-full flex flex-col items-center justify-center text-center py-8">
				<p class="text-sm font-medium text-gray-500 dark:text-gray-400">No {NOTE_VIEW_LABELS[noteView].toLowerCase()} notes</p>
				<p class="text-xs text-gray-400 dark:text-gray-600 mt-1 max-w-xs">
					Choose another view from the <span class="text-gray-600 dark:text-gray-400 font-medium">▾</span> beside Notes.
				</p>
			</div>
		{:else if notesStore.allNotes.length === 0}
			<!-- Empty state -->
			<div class="h-full flex flex-col items-center justify-center text-center py-8">
				<div class="text-3xl mb-3">📌</div>
				<p class="text-sm font-medium text-gray-500 dark:text-gray-400">No notes yet</p>
				<p class="text-xs text-gray-400 dark:text-gray-600 mt-1 max-w-xs">
					Turn on <span class="text-gray-600 dark:text-gray-400 font-medium">Notes</span> in the document toolbar,
					then click anywhere in the contract to pin a note here.
					<br />
					Or right-click a cell in the spreadsheet to add a cell-anchored note.
				</p>
			</div>
		{:else}
			{#each displayNotes as note, i (note.id)}
				{@const chip = anchorChip(note)}
				{#if noteView === 'default' && note.resolved && (i === 0 || !displayNotes[i - 1].resolved)}
					<div class="flex items-center gap-2 pt-1" role="separator" aria-label="Resolved Notes">
						<hr class="flex-1 border-gray-300 dark:border-slate-700" />
						<span class="text-[10px] font-medium text-gray-500 dark:text-gray-400 whitespace-nowrap">Resolved Notes</span>
						<hr class="flex-1 border-gray-300 dark:border-slate-700" />
					</div>
				{/if}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div
					class="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 p-3 space-y-2 cursor-pointer
						hover:border-blue-400 dark:hover:border-blue-700/70 transition-colors"
					onclick={() => onBubbleClick(note)}
					style={note.replyTo ? 'margin-left: ' + Math.min(replyDepth(note), 4) * 1.5 + 'rem' : ''}
					class:border-l-2={!!note.replyTo}
					class:border-l-blue-400={!!note.replyTo}
					class:opacity-60={!!note.resolved}
				>
					<!-- Bubble header -->
					<div class="flex items-center justify-between gap-2">
						<div class="flex items-center gap-2 min-w-0">
							{#if note.replyTo}
								<span class="flex-shrink-0 text-[10px] font-semibold text-gray-500 dark:text-gray-400">Re #{topNumber.get(note.replyTo) ?? ''}</span>
							{:else}
								<span
									class="flex-shrink-0 w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center"
									style="background: {notePalette(note.color).bg}; color: {notePalette(note.color).fg};"
								>
									{topNumber.get(note.id) ?? ''}
								</span>
							{/if}
							<span
								class="text-xs font-medium text-gray-700 dark:text-gray-300 truncate min-w-0 max-w-[7rem]"
								title="Author: {note.author}">{note.author}</span>
							<span class="text-[10px] text-gray-400 dark:text-gray-600 flex-shrink-0">{formatTime(note.createdAt)}</span>
						</div>
						<div class="flex items-center gap-1.5 flex-shrink-0">
						{#if note.hidden}
							<button
								onclick={(e) => { e.stopPropagation(); notesStore.restoreNote(note.id); }}
								class="flex-shrink-0 text-[10px] leading-none px-2 py-0.5 rounded bg-gray-200 text-gray-700 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600 transition-colors"
								title="Restore this note to the Notes pane and its pin"
							>Restore</button>
							<button
								onclick={(e) => { e.stopPropagation(); onDeletePermanently(note.id); }}
								class="flex-shrink-0 text-[10px] leading-none px-2 py-0.5 rounded text-red-700 hover:bg-red-100 dark:text-red-400 dark:hover:bg-red-950/60 transition-colors"
								disabled={!notesStore.isOwnNote(note.id) || !!note.resolved}
								title={notesStore.isOwnNote(note.id) ? 'Permanently delete this note and its replies. Cannot be recovered.' : 'Only the author of this note can delete it'}
							>Delete permanently</button>
						{:else}
						<button
							onclick={(e) => { e.stopPropagation(); onHide(note.id); }}
							disabled={!!note.resolved}
							class="flex-shrink-0 text-gray-400 hover:text-gray-600 dark:text-gray-600 dark:hover:text-gray-400 transition-colors text-xs"
							aria-label="Hide note"
							title="Hide note"
						>
							✕
						</button>
						{/if}
						</div>
					</div>

					<!-- Anchor chip (the visual differentiator between prose and cell notes).
					     Both bubbles still live in the same NotesPane — only this row
					     changes per anchor kind. Click the bubble (above) to jump to the
					     matching location. -->
				<div class="flex items-center gap-1.5 text-[10px] min-w-0">
						{#if chip.kind === 'cell' || chip.kind === 'range' || chip.kind === 'row'}
							<!-- Cell-anchored: "Sheet · column · row N" with the column name
							     tinted (sky-300, matching the column-badge color used in the
							     table viewers' profile badges). `min-w-0 max-w-full` lets the
							     flex chip shrink so the inner `truncate` can ellipsize a long
							     column name (e.g. a header-less CSV) instead of running off. -->
							<span
								class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded
									{chip.kind === 'range' ? 'bg-violet-100 dark:bg-violet-950/60 border border-violet-300 dark:border-violet-900 text-violet-700 dark:text-violet-300' : chip.kind === 'row' ? 'bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300' : 'bg-sky-100 dark:bg-sky-950/60 border border-sky-300 dark:border-sky-900 text-sky-700 dark:text-sky-300'}
									font-mono tabular-nums min-w-0 max-w-full"
								title={chip.kind === 'range' ? `Note on multiple cells — ${chip.text}` : chip.text}
							>
								{#if chip.kind === 'range'}
									<!-- Multi-cell icon: a 2×2 grid of small cells -->
									<svg class="flex-shrink-0 text-violet-600 dark:text-violet-400" width="11" height="11" viewBox="0 0 12 12" fill="currentColor" aria-label="Note on multiple cells" role="img">
										<rect x="0.5" y="0.5" width="4.5" height="4.5" rx="0.8" />
										<rect x="7" y="0.5" width="4.5" height="4.5" rx="0.8" />
										<rect x="0.5" y="7" width="4.5" height="4.5" rx="0.8" />
										<rect x="7" y="7" width="4.5" height="4.5" rx="0.8" />
									</svg>
								{:else}
									<span class="{chip.kind === 'row' ? 'text-emerald-600 dark:text-emerald-500' : 'text-sky-600 dark:text-sky-500'} flex-shrink-0">▦</span>
								{/if}
								<span class="truncate">{chip.text}</span>
							</span>
						{:else}
							<!-- Prose-anchored: short "Clause at offset N" hint. The exact
							     clause text is rendered by the document pin itself. -->
							<span
								class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded
									bg-gray-100 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-gray-500 dark:text-gray-400 font-mono tabular-nums
									min-w-0 max-w-full"
								title={chip.text}
							>
								<span class="text-gray-400 dark:text-gray-500 flex-shrink-0">¶</span>
								<span class="truncate">{chip.text}</span>
							</span>

							<!-- PDF pin-accuracy indicator — same horizontal row as the chip
							     above. PDFs are the ONLY file type where the contract lens
							     (exact DOM offset) and document lens (approximate
							     proportional offset, see PdfViewer.svelte) can disagree on
							     where a note's pin actually lands. Green check = this note
							     was created in the lens you're currently viewing, so its
							     pin here is accurate. Amber ≈ = it was created in the OTHER
							     lens, so the pin here is only approximate. Neither renders
							     for notes created before this field existed (unknown). -->
							{#if isPdf && note.createdInLens}
								{#if note.createdInLens === workspace.effectiveLens}
									<span
										class="text-green-500 dark:text-green-400 flex-shrink-0 text-xs leading-none"
										title="Created in this lens — position is accurate."
										aria-label="Position accurate in this lens"
									>✓</span>
								{:else}
									<span
										class="text-amber-500 dark:text-amber-400 flex-shrink-0 text-xs leading-none"
										title="Approximate — it was placed in the other lens. Switch to the other lens for the exact position."
										aria-label="Position approximate in this lens"
									>≈</span>
								{/if}
							{/if}
						{/if}
					</div>


					<!-- Editor -->
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<textarea
						bind:this={editors[note.id]}
						value={note.body}
						disabled={!notesStore.canEditNote(note.id)}
						oninput={(e) => onInput(note.id, e.currentTarget.value)}
						onclick={(e) => e.stopPropagation()}
						placeholder="Write your note…"
						rows={2}
						class="w-full resize-none rounded-lg bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-sm text-gray-800 dark:text-gray-200
							placeholder-gray-400 dark:placeholder-gray-600 px-2.5 py-2 focus:outline-none focus:border-blue-600
							focus:ring-1 focus:ring-blue-600 transition-colors max-h-40 overflow-y-auto"
						style="field-sizing: content"
					></textarea>
					{#if !note.resolved && !note.hidden && !notesStore.canEditNote(note.id)}
						<p class="text-[10px] text-gray-500 dark:text-gray-400">Read-only in Own notes mode. Switch to Edit others to change {note.author}'s note.</p>
					{/if}
					{#if note.history?.length}
						<div role="presentation" class="text-[10px] text-gray-500 dark:text-gray-400" onclick={(e) => e.stopPropagation()}>
							<details>
								<summary class="cursor-pointer select-none">History ({note.history.length})</summary>
								<ul class="mt-1 space-y-1.5 pl-2 border-l border-gray-200 dark:border-slate-700">
									{#each historyRows(note.history, note) as row, i (i)}
										<li>
											<span class="font-medium text-gray-600 dark:text-gray-300">{row.editor}</span>
											{#if row.colorChanged}<span> · colour was {row.color}</span>{/if}{#if row.hiddenChanged}<span> · was {row.hidden ? 'hidden' : 'shown'}</span>{/if}
											<span class="block whitespace-pre-wrap text-gray-500 dark:text-gray-400">{row.body}</span>
										</li>
									{/each}
								</ul>
							</details>
						</div>
					{/if}
					<div role="presentation" class="space-y-2" onclick={(e) => e.stopPropagation()}>
						{#if replyingToId === note.id && !note.resolved && !note.hidden}
							<div class="space-y-1.5 rounded-lg border border-blue-300 dark:border-blue-900 bg-blue-50/60 dark:bg-slate-900/60 p-2">
								<textarea
									bind:value={replyBody}
									rows={2}
									placeholder="Write a reply…"
									aria-label="Reply to note {topNumber.get(note.id) ?? note.id}"
									class="w-full resize-none rounded-md bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-sm text-gray-800 dark:text-gray-200 placeholder-gray-400 dark:placeholder-gray-600 px-2.5 py-2 focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
								></textarea>
								<p class="text-[10px] text-gray-500 dark:text-gray-400">Posting as <span class="font-medium text-gray-700 dark:text-gray-300">{notesStore.getStoredAuthorName()}</span></p>
								{#if sameAuthor(notesStore.getStoredAuthorName(), note.author)}
									<p class="text-[10px] text-amber-600 dark:text-amber-400">Same author as the original note.</p>
								{/if}
								<div class="flex justify-end gap-2">
									<button type="button" onclick={cancelReply} class="text-[11px] text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors">Cancel</button>
									<button type="button" onclick={() => postReply(note)} disabled={!replyBody.trim()} class="text-[11px] font-medium px-2.5 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">Post reply</button>
								</div>
							</div>
						{:else}
							<div class="flex items-center justify-between gap-2">
								<div class="flex items-center gap-2 min-w-0">
									{#if !note.replyTo}
								<input
									type="checkbox"
									checked={note.resolved}
									onclick={(e) => e.stopPropagation()}
									onchange={(e) => notesStore.setResolved(note.id, e.currentTarget.checked)}
									class="flex-shrink-0 m-0 h-3 w-3 cursor-pointer accent-black dark:accent-white"
									aria-label={note.resolved ? 'Mark Unresolved' : 'Mark Resolved'}
									title={note.resolved ? 'Mark Unresolved' : 'Mark Resolved'}
								/>
							{/if}
									<!-- Swatches stay hidden until the "Color" label is hovered (or focus is inside the group). -->
								{#if !note.replyTo && !note.resolved}
							<div class="note-color-group" role="presentation" onclick={(e) => e.stopPropagation()}>
								<span class="note-color-label" title="Change this note's color">Color</span>
								<span class="note-color-swatches">
									{#each swatchOptions(note.color) as c, slot (slot)}
										<button
											type="button"
											onclick={(e) => { e.stopPropagation(); notesStore.setColor(note.id, c === 'yellow' ? undefined : c); }}
											aria-label="Color this note {c}"
											title="Color this note {c}"
											class="note-color-swatch"
											style="background: {notePalette(c === 'yellow' ? undefined : c).bg};"
										></button>
									{/each}
								</span>
							</div>
							{/if}
								</div>
								<div class="flex justify-end flex-shrink-0">
									{#if !note.resolved && !note.hidden}<button type="button" onclick={() => openReply(note)} class="text-[9px] leading-none px-2 py-0.5 rounded bg-gray-200 text-gray-700 hover:bg-gray-300 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600 transition-colors" title="Reply to this note">Reply</button>{/if}
								</div>
							</div>
						{/if}
					</div>
				</div>
			{/each}
		{/if}
	</div>

	<!-- Footer hint -->
	<div class="flex-shrink-0 border-t border-gray-200 dark:border-slate-800 px-4 py-2">
		<p class="text-[10px] text-gray-400 dark:text-gray-600 text-center">
			Notes stay on your device and travel inside the export.
		</p>
	</div>
</div>

<style>
	/* The "Color" label and the swatches share ONE grid cell, so the swatches replace the word on
	   hover instead of overlapping neighbouring header content (the timestamp). Swatches are only
	   transparent (not pointer-inert) while hidden, so a press and release that straddle the hover
	   reveal still land on the same button; the label ignores the pointer. */
	.note-color-group {
		display: inline-grid;
		align-items: center;
		justify-items: center;
		min-width: 32px;
	}
	.note-color-label,
	.note-color-swatches {
		grid-area: 1 / 1;
		transition: opacity 120ms ease-out;
	}
	.note-color-label {
		font-size: 10px;
		color: #9ca3af;
		cursor: default;
		user-select: none;
		pointer-events: none;
	}
	:global(.dark) .note-color-label { color: #4b5563; }
	.note-color-swatches {
		display: flex;
		align-items: center;
		gap: 6px;
		opacity: 0;
	}
	.note-color-group:hover .note-color-label,
	.note-color-group:focus-within .note-color-label {
		opacity: 0;
	}
	.note-color-group:hover .note-color-swatches,
	.note-color-group:focus-within .note-color-swatches {
		opacity: 1;
	}
	.note-color-swatch {
		width: 12px;
		height: 12px;
		border-radius: 2px;
		border: 0;
		padding: 0;
		cursor: pointer;
		opacity: 0.8;
	}
	.note-color-swatch:hover {
		opacity: 1;
	}
	/* Touch screens have no hover to reveal the swatches, so keep hidden ones inert there. */
	@media (hover: none) {
		.note-color-swatches { pointer-events: none; }
		.note-color-group:focus-within .note-color-swatches { pointer-events: auto; }
	}
	@media (prefers-reduced-motion: reduce) {
		.note-color-label,
		.note-color-swatches { transition: none; }
	}
</style>
