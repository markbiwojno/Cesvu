<script lang="ts" module>
	/**
	 * A tiny drawn preview of what each report produces, so people can choose
	 * by output instead of by reading. Purely decorative (aria-hidden); the
	 * option's title and description carry the meaning.
	 */
	export type ThumbKind =
		| 'column-visual'
		| 'summary'
		| 'cell-commentary'
		| 'duplication'
		| 'outlier'
		| 'benford'
		| 'text-analysis'
		| 'contract'
		| 'playbook-search'
		| 'key-facts'
		| 'document-notes'
		| 'auto-report'
		| 'key-dates';
</script>

<script lang="ts">
	interface Props {
		kind: ThumbKind;
	}
	let { kind }: Props = $props();

	/** Every report is a PDF, except the calendar export, which is an .ics file. */
	const badge = $derived(kind === 'key-dates' ? { label: 'ICS', fill: '#2563eb' } : { label: 'PDF', fill: '#dc2626' });
</script>

<!-- 56x72 "sheet". Ink strokes use currentColor; the accent is the one warm colour. -->
<svg viewBox="0 0 56 72" class="h-full w-full" aria-hidden="true" fill="none">
	{#if kind === 'column-visual'}
		<rect x="9" y="42" width="7" height="14" rx="1.5" fill="currentColor" opacity="0.35" />
		<rect x="20" y="30" width="7" height="26" rx="1.5" fill="var(--accent)" />
		<rect x="31" y="36" width="7" height="20" rx="1.5" fill="currentColor" opacity="0.35" />
		<rect x="42" y="22" width="7" height="34" rx="1.5" fill="currentColor" opacity="0.55" />
		<path d="M8 59.5h42" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
		<path d="M9 14h22M9 19h13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.45" />
	{:else if kind === 'summary'}
		<path d="M9 14h20" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="0.55" />
		<path d="M9 25h38M9 32h38M9 39h38" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.3" />
		<path d="M9 46.5h38" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
		<path d="M9 55h16" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" />
		<path d="M36 55h11" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" />
	{:else if kind === 'cell-commentary'}
		<path d="M9 16h38M9 23h38M9 30h38" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.3" />
		<rect x="22" y="21" width="13" height="4.4" rx="1.2" fill="var(--accent)" opacity="0.28" />
		<path d="M16 40h30a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H29l-6 5v-5h-7a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3Z" fill="var(--accent)" opacity="0.9" />
		<path d="M18 45h26M18 49.5h15" stroke="white" stroke-width="1.4" stroke-linecap="round" opacity="0.85" />
	{:else if kind === 'duplication'}
		<rect x="8" y="18" width="40" height="9" rx="2.5" stroke="var(--accent)" stroke-width="1.6" />
		<rect x="8" y="34" width="40" height="9" rx="2.5" stroke="var(--accent)" stroke-width="1.6" />
		<path d="M14 22.5h14M14 38.5h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.55" />
		<path d="M38 22.5h4M38 38.5h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.55" />
		<path d="M8 53h40M8 60h26" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.28" />
	{:else if kind === 'outlier'}
		<path d="M8 56h40M8 56V14" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
		<circle cx="15" cy="44" r="2.2" fill="currentColor" opacity="0.4" />
		<circle cx="21" cy="40" r="2.2" fill="currentColor" opacity="0.4" />
		<circle cx="27" cy="43" r="2.2" fill="currentColor" opacity="0.4" />
		<circle cx="33" cy="38" r="2.2" fill="currentColor" opacity="0.4" />
		<circle cx="39" cy="41" r="2.2" fill="currentColor" opacity="0.4" />
		<circle cx="45" cy="22" r="3" fill="var(--accent)" />
		<circle cx="18" cy="20" r="3" fill="var(--accent)" />
		<path d="M8 33h40" stroke="var(--accent)" stroke-width="1" stroke-dasharray="2.5 2.5" stroke-linecap="round" />
	{:else if kind === 'benford'}
		<!-- falling first-digit bars with the Benford curve drawn over them -->
		<rect x="9" y="18" width="4.5" height="38" rx="1" fill="currentColor" opacity="0.35" />
		<rect x="15.5" y="30" width="4.5" height="26" rx="1" fill="currentColor" opacity="0.35" />
		<rect x="22" y="37" width="4.5" height="19" rx="1" fill="currentColor" opacity="0.35" />
		<rect x="28.5" y="42" width="4.5" height="14" rx="1" fill="currentColor" opacity="0.35" />
		<rect x="35" y="46" width="4.5" height="10" rx="1" fill="currentColor" opacity="0.35" />
		<rect x="41.5" y="48" width="4.5" height="8" rx="1" fill="currentColor" opacity="0.35" />
		<path d="M11 15C17 31 23 38 29 42S41 49 44 51" stroke="var(--accent)" stroke-width="1.8" stroke-linecap="round" />
		<path d="M8 59.5h40" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
	{:else if kind === 'text-analysis'}
	  <!-- a few words sized by how often they appear, one picked out -->
	  <text x="9" y="26" font-size="11" font-weight="700" fill="var(--accent)">remodel</text>
	  <text x="9" y="39" font-size="8" font-weight="600" fill="currentColor" opacity="0.5">paint</text>
	  <text x="31" y="39" font-size="6.5" font-weight="600" fill="currentColor" opacity="0.4">roof</text>
	  <text x="9" y="50" font-size="6" font-weight="600" fill="currentColor" opacity="0.32">tile</text>
	  <text x="24" y="50" font-size="7.5" font-weight="600" fill="currentColor" opacity="0.45">deck</text>
	  <text x="9" y="60" font-size="5.5" font-weight="600" fill="currentColor" opacity="0.28">plumbing</text>
	{:else if kind === 'contract'}
		<rect x="9" y="14" width="3" height="10" rx="1.5" fill="#dc2626" />
		<rect x="9" y="29" width="3" height="10" rx="1.5" fill="#f59e0b" />
		<rect x="9" y="44" width="3" height="10" rx="1.5" fill="#16a34a" />
		<path d="M17 16.5h30M17 21.5h20M17 31.5h30M17 36.5h22M17 46.5h30M17 51.5h16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.38" />
	{:else if kind === 'playbook-search'}
		<!-- a page of text with a phrase picked out and ticked (found), and a red mark beside a line (an alert) -->
		<rect x="9" y="10" width="38" height="52" rx="2" stroke="currentColor" stroke-width="1.2" opacity="0.5" />
		<path d="M14 18h28M14 23h22M14 28h28M14 41h26M14 46h20M14 51h27" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.3" />
		<rect x="13" y="31.5" width="22" height="5" rx="1.5" fill="var(--accent)" opacity="0.28" />
		<circle cx="43" cy="34" r="4" fill="#16a34a" />
		<path d="M41.2 34.1l1.4 1.4 2.5-2.7" stroke="white" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
		<rect x="5" y="44" width="3" height="5" rx="1.5" fill="#dc2626" />
	{:else if kind === 'key-facts'}
		<!-- a page of text with a few figures picked out: a date, an amount and a percentage -->
		<rect x="9" y="10" width="38" height="52" rx="2" stroke="currentColor" stroke-width="1.2" opacity="0.5" />
		<path d="M14 18h28M14 24h21M14 30h28M14 48h24M14 54h17" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.3" />
		<rect x="13" y="33" width="13" height="5" rx="1.5" fill="var(--accent)" opacity="0.4" />
		<rect x="28" y="33" width="9" height="5" rx="1.5" fill="#facc15" opacity="0.75" />
		<rect x="13" y="40.5" width="9" height="5" rx="1.5" fill="#60a5fa" opacity="0.6" />
		<rect x="24" y="40.5" width="14" height="5" rx="1.5" fill="#34d399" opacity="0.6" />
	{:else if kind === 'auto-report'}
		<!-- a sheet (one column picked out) turning into a finished report page, with a tick for "ready" -->
		<rect x="5" y="26" width="14" height="20" rx="2" stroke="currentColor" stroke-width="1.2" opacity="0.5" />
		<path d="M5 32.7h14M5 39.3h14M12.5 26v20" stroke="currentColor" stroke-width="1" opacity="0.35" />
		<rect x="12.5" y="26" width="6.5" height="20" fill="var(--accent)" opacity="0.22" />
		<path d="M12.5 26v20" stroke="var(--accent)" stroke-width="1.6" stroke-linecap="round" />
		<path d="M21 36h4.5M23.3 33.3 26 36l-2.7 2.7" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
		<rect x="27" y="19" width="24" height="34" rx="2" stroke="currentColor" stroke-width="1.2" opacity="0.5" />
		<path d="M30 24h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.55" />
		<rect x="30.5" y="34" width="4" height="8" rx="0.8" fill="currentColor" opacity="0.35" />
		<rect x="36.5" y="28.5" width="4" height="13.5" rx="0.8" fill="var(--accent)" />
		<rect x="42.5" y="36.5" width="4" height="5.5" rx="0.8" fill="currentColor" opacity="0.35" />
		<path d="M30 44.5h17.5M30 48h12" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.3" />
		<circle cx="46.5" cy="23.8" r="3.3" fill="var(--accent)" />
		<path d="M44.9 23.9l1.2 1.2 2.2-2.4" stroke="white" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" />
	{:else if kind === 'key-dates'}
		<!-- a calendar page with a few days marked, two of them picked out -->
		<rect x="9" y="12" width="38" height="44" rx="3" stroke="currentColor" stroke-width="1.2" opacity="0.5" />
		<path d="M9 22h38" stroke="currentColor" stroke-width="1.2" opacity="0.5" />
		<path d="M17 9v6M39 9v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity="0.6" />
		<path d="M14 29h4M22 29h4M30 29h4M38 29h4M14 36h4M22 36h4M38 36h4M14 43h4M30 43h4M38 43h4" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="0.3" />
		<rect x="28" y="33.5" width="8" height="5.5" rx="1.5" fill="var(--accent)" />
		<rect x="20" y="40.5" width="8" height="5.5" rx="1.5" fill="var(--accent)" opacity="0.4" />
	{:else}
		<path d="M10 16h36M10 22h36M10 28h24M10 38h36M10 44h30M10 50h36" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.3" />
		<rect x="35" y="12" width="11" height="9" rx="2" fill="#facc15" />
		<text x="40.5" y="19.2" text-anchor="middle" font-size="6.5" font-weight="700" fill="#713f12">1</text>
		<rect x="29" y="34" width="11" height="9" rx="2" fill="#facc15" />
		<text x="34.5" y="41.2" text-anchor="middle" font-size="6.5" font-weight="700" fill="#713f12">2</text>
	{/if}

	<!-- File-type badge: shows what the option produces. -->
	<g data-testid="file-badge">
		<rect x="32" y="61" width="22" height="10" rx="2.2" fill={badge.fill} />
		<text x="43" y="68.4" text-anchor="middle" font-size="6.6" font-weight="800" fill="white" font-family="Arial, Helvetica, sans-serif" letter-spacing="0.3">{badge.label}</text>
	</g>
</svg>
