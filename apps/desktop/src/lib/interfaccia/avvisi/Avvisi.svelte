<!--
	Gli avvisi (design system, componenti/cartella.css, .avviso; `percorso-v1.2`, #avvisi): in alto a destra, sotto la barra
	della finestra; con «Progetti e chat» aperto stanno in basso, per non coprire la ricerca (lo dice il foglio). Più avvisi
	insieme si impilano dal bordo: il più nuovo sul bordo, dove l'occhio già guarda, gli altri a un passo `--s-2`, e
	scorrono di un posto quando ne arriva o ne esce uno (la traduzione la fa il foglio, con `--t-medio`). Al massimo tre (la
	coda, `avvisi.svelte.ts`). Ognuno dice che cosa è successo e, se c'è, che cosa si può fare; si ferma solo se il puntatore si
	muove sopra di lui o se il fuoco ci entra, poi se ne va da solo (`aspetto/avviso.ts`). Si annunciano al lettore di schermo.

	Entrano dal loro posto: dall'alto (scendono) quelli in cima, dal basso (salgono) quelli in fondo, come `data-verso` del disegno; escono
	sfumando sul posto, senza muoversi (`avvisoEsce`, come `chiudiAvviso`); e quando nascono dal gesto di un menu che si chiude, o mentre un altro
	avviso se ne va («Copia l'indirizzo» → «Indirizzo copiato»), dopo che quello è uscito (`attesa`, avvisi.svelte.ts).

	Il posto di chi esce resta suo finché non è uscito del tutto, e se un avviso nuovo lo aspetta, finché il nuovo non è entrato: quelli sotto non
	salgono mentre chi sta sopra sfuma (nessuna carta passa sopra un'altra che sfuma) e si muovono una volta sola, in un verso solo, quando il posto
	si libera o lo prende il nuovo (giudizio dell'app #432/#434, N1 e m2: prima salivano subito, fino in cima, e riscendevano quando entrava il nuovo).

	Dove stanno (#432): con il risultato in vista la pila parte dentro la finestra della pagina e non ne copre i comandi; al
	telefono col foglio chiuso sta sotto la testata della chat; il posto lo misura `postoDegliAvvisi` e lo dice il foglio.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { postoDegliAvvisi, seguiIlPuntatore, tempoDellAvviso } from '../../aspetto/avviso';
	import { avvisoEsce, entraAvviso, quantoMancaAUscire } from '../../aspetto/transizioni';
	import { avvisi, avvisiAspettano, togli } from '../../avvisi.svelte';
	import { escPrima } from '../../aspetto/tastiera';
	import { m } from '../../paraglide/messages.js';

	let { elencoAperto = false }: { elencoAperto?: boolean } = $props();

	let pila = $state<HTMLElement>();
	/**
	 * Dal più nuovo al più vecchio: il più nuovo sta sul bordo. Chi è nato mentre un menu o un altro avviso sta ancora uscendo dal suo posto non c'è
	 * finché quello non ha finito (`attesa`, avvisi.svelte.ts): entra dopo, mai insieme (giudizio dell'app #432, B1 e B2).
	 */
	const inOrdine = $derived(avvisi.filter((a) => !a.attesa).reverse());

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
		const chiudibili = avvisi.filter((a) => !a.fermo && !a.attesa);
		if (!chiudibili.length || escPrima('avvisi')) return;
		const piuNuovo = chiudibili.reduce((a, b) => (b.id > a.id ? b : a));
		e.preventDefault();
		togli(piuNuovo.id);
	}

	/**
	 * La pila del disegno (cartella.js, impila): ognuno spostato di quanto sono alti quelli più nuovi, più il passo. Chi sta uscendo conta ancora e
	 * non si muove: tiene il suo posto, dov'è, finché non è uscito del tutto (`data-esce="finito"`), così né quelli sotto salgono mentre sfuma né lui
	 * scivola in un posto che si è liberato sopra (due × in fretta: il secondo sfumava salendo di 34 px). Dal più nuovo al più vecchio (la chiave è
	 * crescente): un avviso che esce resta nel documento nel suo posto, e quello nuovo sta in cima.
	 */
	function impila(): void {
		if (!pila) return;
		postoDegliAvvisi();
		const radice = getComputedStyle(document.documentElement);
		const passo = parseFloat(radice.getPropertyValue('--s-2')) * parseFloat(radice.fontSize);
		const verso = elencoAperto ? -1 : 1;
		let y = 0;
		const inPila = [
			...pila.querySelectorAll<HTMLElement>('.avviso:not([data-esce="finito"])')
		].sort((a, b) => Number(b.dataset.avviso) - Number(a.dataset.avviso));
		for (const a of inPila) {
			if (a.getAttribute('data-esce') === '') {
				// chi sta uscendo resta dov'è: quelli sotto cominciano dopo di lui, qualunque cosa sia successa sopra
				const dov = (parseFloat(a.style.translate.split(' ')[1] ?? '') || 0) * verso;
				y = Math.max(y, dov + a.offsetHeight + passo);
				continue;
			}
			a.style.translate = `0 ${verso * y}px`;
			y += a.offsetHeight + passo;
		}
	}
	/** Qualcosa sta ancora uscendo (ha cominciato e non ha finito): chi nasce adesso aspetta che abbia finito, anche se il suo tempo dice che è già ora. */
	const staUscendo = (): boolean => !!pila?.querySelector('.avviso[data-esce=""]');
	/** Quanto aspettare prima che nasca un avviso: ciò che manca a chi esce (`quantoMancaAUscire`) e, finché uno è ancora nel documento, un fotogramma. */
	const quantoAspettare = (): number => Math.max(quantoMancaAUscire(), staUscendo() ? 16 : 0);
	/** Chi esce ha finito: il suo posto si libera e quelli sotto salgono, salvo che un avviso nuovo lo aspetti (entrando, rifà la pila lui, una volta sola). */
	function uscito(avviso: HTMLElement): void {
		avviso.setAttribute('data-esce', 'finito');
		if (!avvisi.some((a) => a.attesa)) impila();
	}
	// Il posto si decide **prima** che l'avviso entri nel documento, così nasce già dov'è e non scivola da un altro posto (la
	// transizione di `top` del foglio vale solo per i cambi di posto: giudizio #432/#434, M1)
	$effect.pre(() => {
		void inOrdine.length;
		void elencoAperto;
		if (inOrdine.length) untrack(() => postoDegliAvvisi());
	});
	/** Quanti avvisi nuovi aspettano chi esce: se uno se ne va prima di entrare, il posto che teneva si libera e la pila si rifà. */
	const inAttesa = $derived(avvisi.filter((a) => a.attesa).length);
	$effect(() => {
		void inOrdine
			.map((a) => `${a.id}:${a.volta}:${a.titolo}:${a.dettaglio ?? ''}:${a.seconda?.nome ?? ''}`)
			.join();
		void elencoAperto;
		void inAttesa;
		void tick().then(impila);
	});
	// Il posto segue la pagina: la forma che cambia, la finestra che si ridimensiona, la misura del testo, il risultato che si apre e si
	// chiude (il foglio del telefono, «Mostra solo la chat»). Solo se c'è un avviso in vista.
	onMount(() => {
		let fotogramma = 0;
		const rimpila = (): void => {
			cancelAnimationFrame(fotogramma);
			fotogramma = requestAnimationFrame(() => {
				if (pila?.querySelector('.avviso:not([data-esce])')) impila();
			});
		};
		const osservaRadice = new MutationObserver(rimpila);
		osservaRadice.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['data-senza-risultato', 'data-stretta', 'data-scena', 'data-misura']
		});
		const osservaRisultato = new MutationObserver(rimpila);
		osservaRisultato.observe(document.body, {
			attributes: true,
			subtree: true,
			attributeFilter: ['data-aperta', 'hidden']
		});
		addEventListener('forma', rimpila);
		addEventListener('resize', rimpila);
		const smettiDiSeguire = seguiIlPuntatore();
		// la logica aspetta, per un avviso nato mentre un menu o un altro avviso sta uscendo dal suo posto, che abbia finito di uscire (`attesa`, avvisi.svelte.ts)
		const smettiDiAspettare = avvisiAspettano(quantoAspettare);
		return () => {
			smettiDiAspettare();
			cancelAnimationFrame(fotogramma);
			osservaRadice.disconnect();
			osservaRisultato.disconnect();
			removeEventListener('forma', rimpila);
			removeEventListener('resize', rimpila);
			smettiDiSeguire();
		};
	});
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
			use:tempoDellAvviso={{
				dura: a.dura,
				volta: a.volta,
				fermo: !!a.fermo,
				scade: () => togli(a.id)
			}}
			in:entraAvviso
			out:avvisoEsce
			onoutrostart={(e) => e.currentTarget.setAttribute('data-esce', '')}
			onoutroend={(e) => uscito(e.currentTarget)}
		>
			<!-- titolo e testo in un blocco solo, come nel disegno (index.html, #avviso): sono una riga di grid, senza lo spazio fra le due (116 px contro 103) -->
			<div>
				<p class="avviso__titolo">{a.titolo}</p>
				{#if a.dettaglio}<p class="avviso__testo">{a.dettaglio}</p>{/if}
			</div>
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
