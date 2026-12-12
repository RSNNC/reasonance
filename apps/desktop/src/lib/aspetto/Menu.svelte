<!--
	Il menu del design system (componenti/menu.css): nasce dal comando che lo apre e gli sta accanto (al telefono sale dal
	basso, lo fa il foglio); dentro, le voci sono righe intere. Frecce, Home e Fine, la lettera, Tab che gira; Esc e il
	clic fuori lo chiudono e il fuoco torna al comando (aspetto/tastiera.ts). Entra salendo e sfumando, esce sfumando
	(aspetto/transizioni.ts).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { tick } from 'svelte';
	import { menu, fuocoCheTorna } from './tastiera';
	import { entra, esce } from './transizioni';

	let {
		aperto = $bindable(false),
		ancora,
		etichetta,
		ruolo = 'menu',
		id,
		children
	}: {
		aperto?: boolean;
		/** Il comando che apre il menu: il menu gli sta accanto, e il fuoco ci torna. */
		ancora?: HTMLElement | undefined;
		etichetta: string;
		/** `dialog` per i menu del disegno che hanno dentro scelte e titoli («Chi lavora con te», «Dove lavoriamo»). */
		ruolo?: 'menu' | 'dialog';
		id?: string | undefined;
		children: Snippet;
	} = $props();

	let carta = $state<HTMLElement>();
	let x = $state(0);
	let y = $state(0);

	function chiudi(): void {
		aperto = false;
		ancora?.focus({ preventScroll: true });
	}

	$effect(() => {
		if (!aperto) return;
		const r = ancora?.getBoundingClientRect();
		// il menu sta a 0,375 rem dal comando che lo apre, sotto e, se sotto non c'è posto, sopra (`apriMenu` del percorso:
		// `r.bottom + rem() * 0.375`; prima gli stava attaccato, giudizio a P8: 0 px contro 6)
		const stacco = parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.375;
		if (r) {
			x = r.left;
			y = r.bottom + stacco;
		}
		void tick().then(() => {
			// il menu resta dentro la finestra: se uscirebbe a destra si sposta; se uscirebbe in basso sale sopra il comando,
			// o, se sopra non c'è posto, quanto basta per restare dentro
			const c = carta?.getBoundingClientRect();
			const margine = parseFloat(getComputedStyle(document.documentElement).fontSize) / 2;
			if (c && r) {
				if (c.right > innerWidth - margine) x = Math.max(margine, innerWidth - margine - c.width);
				if (c.bottom > innerHeight - margine)
					y =
						r.top - c.height - stacco > margine
							? r.top - c.height - stacco
							: Math.max(margine, innerHeight - margine - c.height);
			}
			(
				carta?.querySelector<HTMLElement>('[aria-checked="true"]') ??
				carta?.querySelector<HTMLElement>('button:not([disabled]), a[href]')
			)?.focus();
		});
		const fuori = (e: PointerEvent) => {
			const t = e.target as Node;
			if (!carta?.contains(t) && !ancora?.contains(t)) aperto = false;
		};
		addEventListener('pointerdown', fuori, true);
		return () => removeEventListener('pointerdown', fuori, true);
	});
</script>

{#if aperto}
	<div
		bind:this={carta}
		{id}
		class="menu"
		role={ruolo}
		aria-label={etichetta}
		style:--x="{x}px"
		style:--y="{y}px"
		use:menu={{ onesc: chiudi }}
		use:fuocoCheTorna
		in:entra
		out:esce
	>
		{@render children()}
	</div>
{/if}
