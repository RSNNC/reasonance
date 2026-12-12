<!--
	Gli avvisi (design system, componenti/cartella.css, .avviso; `percorso-v1.2`, #avvisi): in alto a destra, sotto la barra
	della finestra; con «Progetti e chat» aperto stanno in basso, per non coprire la ricerca (lo dice il foglio). Più avvisi
	insieme si impilano dal bordo: il più nuovo sul bordo, dove l'occhio già guarda, gli altri a un passo `--s-2`, e
	scorrono di un posto quando ne arriva o ne esce uno (la traduzione la fa il foglio, con `--t-medio`). Al massimo tre (la
	coda, `avvisi.svelte.ts`). Ognuno dice che cosa è successo e, se c'è, che cosa si può fare; resta mentre ci sei sopra
	col mouse o col fuoco, poi se ne va da solo. Si annunciano al lettore di schermo.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { entra, esce } from '../../aspetto/transizioni';
	import { avvisi, togli } from '../../avvisi.svelte';
	import { escPrima } from '../../aspetto/tastiera';
	import { m } from '../../paraglide/messages.js';

	let { elencoAperto = false }: { elencoAperto?: boolean } = $props();

	let pila = $state<HTMLElement>();
	/** Dal più nuovo al più vecchio: il più nuovo sta sul bordo. */
	const inOrdine = $derived([...avvisi].reverse());

	// ---------- Esc (percorso-v1.3): l'ultimo gradino, e l'avviso che ha il fuoco ----------
	/** Dove era il fuoco prima di entrare in un avviso (con Tab): ci torna quando l'avviso si chiude con Esc. */
	let primaDiEntrare: HTMLElement | null = null;
	function entraNellAvviso(e: FocusEvent): void {
		const da = e.relatedTarget as HTMLElement | null;
		if (!da || !pila?.contains(da)) primaDiEntrare = da;
	}
	/** Con il fuoco dentro un avviso Esc chiude quello, prima di ogni altra cosa (fase di cattura). */
	function escNellAvviso(e: KeyboardEvent): void {
		if (e.key !== 'Escape' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
		const qui = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
			'.avviso[data-avviso]'
		);
		// l'avviso fermo non si chiude mai con Esc
		if (!qui || !pila?.contains(qui) || qui.hasAttribute('data-fermo')) return;
		e.preventDefault();
		e.stopPropagation();
		togli(Number(qui.dataset.avviso));
		const torna =
			primaDiEntrare?.isConnected && !pila.contains(primaDiEntrare)
				? primaDiEntrare
				: document.querySelector<HTMLElement>('#domanda');
		torna?.focus({ preventScroll: true });
	}
	/** Se non c'è niente da chiudere prima, Esc chiude l'avviso più nuovo. */
	function escUltimo(e: KeyboardEvent): void {
		if (
			e.key !== 'Escape' ||
			e.defaultPrevented ||
			e.altKey ||
			e.ctrlKey ||
			e.metaKey ||
			e.shiftKey
		)
			return;
		const chiudibili = avvisi.filter((a) => !a.fermo);
		if (!chiudibili.length || escPrima('avvisi')) return;
		const piuNuovo = chiudibili.reduce((a, b) => (b.id > a.id ? b : a));
		e.preventDefault();
		togli(piuNuovo.id);
	}

	/** La pila del disegno (cartella.js, impila): ognuno spostato di quanto sono alti quelli più nuovi, più il passo. */
	function impila(): void {
		if (!pila) return;
		const radice = getComputedStyle(document.documentElement);
		const passo = parseFloat(radice.getPropertyValue('--s-2')) * parseFloat(radice.fontSize);
		const verso = elencoAperto ? -1 : 1;
		let y = 0;
		for (const a of pila.querySelectorAll<HTMLElement>('.avviso:not([data-esce])')) {
			a.style.translate = `0 ${verso * y}px`;
			y += a.offsetHeight + passo;
		}
	}
	$effect(() => {
		void inOrdine
			.map((a) => `${a.id}:${a.volta}:${a.titolo}:${a.dettaglio ?? ''}:${a.seconda?.nome ?? ''}`)
			.join();
		void elencoAperto;
		void tick().then(impila);
	});

	function aTempo(el: HTMLElement, p: { id: number; dura: number; volta: number; fermo: boolean }) {
		let { id, dura, fermo } = p;
		let resta = dura;
		let partito = performance.now();
		/** L'avviso fermo non ha tempo: resta finché la cosa non si risolve. */
		const via = (ms: number) =>
			fermo || !Number.isFinite(ms) ? undefined : setTimeout(() => togli(id), ms);
		let t = via(resta);
		const ferma = () => {
			clearTimeout(t);
			resta -= performance.now() - partito;
		};
		const riparti = () => {
			if (el.matches(':hover, :focus-within')) return;
			partito = performance.now();
			t = via(Math.max(1200, resta));
		};
		el.addEventListener('pointerenter', ferma);
		el.addEventListener('focusin', ferma);
		el.addEventListener('pointerleave', riparti);
		el.addEventListener('focusout', riparti);
		return {
			// lo stesso avviso aggiornato (lo stesso titolo): il suo tempo riparte da capo
			update(n: { id: number; dura: number; volta: number; fermo: boolean }) {
				({ id, dura, fermo } = n);
				clearTimeout(t);
				resta = dura;
				partito = performance.now();
				if (!el.matches(':hover, :focus-within')) t = via(resta);
			},
			destroy: () => clearTimeout(t)
		};
	}
</script>

<svelte:window onkeydowncapture={escNellAvviso} onkeydown={escUltimo} />

<div class="avvisi" bind:this={pila} role="status" aria-live="polite" onfocusin={entraNellAvviso}>
	{#each inOrdine as a (a.id)}
		<div
			class="avviso"
			data-avviso={a.id}
			data-fermo={a.fermo ? '' : undefined}
			data-errore={a.errore ? '' : undefined}
			role={a.fermo ? 'alert' : undefined}
			use:aTempo={{ id: a.id, dura: a.dura, volta: a.volta, fermo: !!a.fermo }}
			in:entra
			out:esce
			onoutrostart={(e) => {
				e.currentTarget.setAttribute('data-esce', '');
				impila();
			}}
		>
			<p class="avviso__titolo">{a.titolo}</p>
			{#if a.dettaglio}<p class="avviso__testo">{a.dettaglio}</p>{/if}
			{#if a.azione || a.seconda}
				<!-- i comandi in una riga (percorso-v1.5.1, .avviso__comandi): il primo può essere il primario -->
				<div class="avviso__comandi">
					{#if a.azione}
						<button
							type="button"
							class="comando {a.primaria ? 'comando--primario' : 'comando--discreto'}"
							onclick={() => {
								const az = a.azione;
								az?.fa();
								if (!az?.resta) togli(a.id);
							}}>{a.azione.nome}</button
						>
					{/if}
					{#if a.seconda}
						<button
							type="button"
							class="comando comando--discreto"
							onclick={() => {
								a.seconda?.fa();
								togli(a.id);
							}}>{a.seconda.nome}</button
						>
					{/if}
				</div>
			{/if}
			{#if !a.fermo}
				<!-- la × nell'angolo, accanto al titolo (percorso-v1.3); ultima nel giro del Tab. L'avviso fermo non ce l'ha -->
				<button
					type="button"
					class="comando comando--discreto comando--icona avviso__chiudi"
					aria-label={m.avvisi_chiudi()}
					title={m.avvisi_chiudi()}
					onclick={() => togli(a.id)}><Icona nome="chiudi" /></button
				>
			{/if}
		</div>
	{/each}
</div>
