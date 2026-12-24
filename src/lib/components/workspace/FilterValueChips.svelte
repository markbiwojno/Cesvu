<script lang="ts">
	/**
	 * The values of one text "contains" condition, shown as chips. Enter, a comma, or leaving the box
	 * adds the typed value. Backspace on an empty box removes the last chip. With more than two chips
	 * the list folds into a count until it is opened. The parent owns the values and decides when to
	 * publish the filter.
	 */
	interface Props {
		label: string;
		values: string[];
		draft: string;
		placeholder?: string;
		/** New chip list and draft. `debounce` is true while the user is still typing. */
		onchange: (values: string[], draft: string, debounce: boolean) => void;
	}

	let { label, values, draft, placeholder = 'value…', onchange }: Props = $props();

	const FOLD_AT = 2;
	let expanded = $state(false);
	const folded = $derived(values.length > FOLD_AT && !expanded);

	function onInput(e: Event) {
		const text = (e.currentTarget as HTMLInputElement).value;
		if (!text.includes(',')) {
			onchange(values, text, true);
			return;
		}
		const parts = text.split(',');
		const rest = parts.pop() ?? '';
		const added = parts.filter((p) => p.trim() !== '');
		onchange([...values, ...added], rest, true);
	}

	/** Turn the typed value into a chip and publish. Nothing happens when the box is blank. */
	function commitDraft() {
		if (draft.trim() === '') return;
		onchange([...values, draft], '', false);
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			commitDraft();
		} else if (e.key === 'Backspace' && draft === '' && values.length > 0) {
			onchange(values.slice(0, -1), '', false);
		}
	}

	function removeAt(index: number) {
		onchange(values.filter((_, i) => i !== index), draft, false);
	}
</script>

<div class="flex flex-wrap items-center gap-1">
	{#if values.length > FOLD_AT}
		<button
			type="button"
			onclick={() => (expanded = !expanded)}
			class="inline-flex items-center gap-1 rounded-full border border-amber-400 bg-amber-100 px-2 py-0.5 text-xs text-amber-900 hover:border-amber-600 dark:border-amber-700/60 dark:bg-amber-900/60 dark:text-amber-100"
			aria-expanded={!folded}
			title={folded ? 'Show the values' : 'Fold the values'}
		>
			{values.length} values <span aria-hidden="true">{folded ? '▸' : '▾'}</span>
		</button>
	{/if}
	{#if !folded}
		{#each values as v, i (i)}
			<span
				class="inline-flex items-center gap-1 rounded-full border border-amber-400 bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-900/60 dark:text-amber-100"
			>
				<span class="max-w-[12rem] truncate" title={v}>{v}</span>
				<button
					type="button"
					onclick={() => removeAt(i)}
					class="leading-none text-amber-600/80 hover:text-rose-600 dark:hover:text-rose-300"
					aria-label="Remove value {v}"
				>✕</button>
			</span>
		{/each}
	{/if}
	<input
		type="text"
		class="bg-white border border-amber-400 text-amber-900 placeholder-amber-400 dark:bg-amber-900/40 dark:border-amber-700/60 dark:text-amber-100 dark:placeholder-amber-500/60 rounded px-2 py-0.5 text-xs focus:outline-none focus:border-amber-500 w-40"
		value={draft}
		oninput={onInput}
		onkeydown={onKeydown}
		onblur={() => { if (draft.trim() !== '') commitDraft(); }}
		{placeholder}
		aria-label={label}
	/>
</div>
