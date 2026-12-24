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

	Mai una carta sopra un'altra (#436, punto 1): un avviso che nasce mentre la pila si sta ancora muovendo aspetta che sia ferma; se per fargli
	posto la pila deve scendere, prima scende (`--t-medio`) e poi entra lui (`Avviso.svelte`, `entraAvviso`). Con meno movimento (punto 2) la pila
	non scivola: le carte che cambiano posto sfumano via, cambiano posto di colpo e tornano (`dentroSfumatura`), e l'entrata è solo opacità.
	L'avviso fermo nella forma stretta della casa non sta nella pila: è una riga della casa (`casa/Casa.svelte`, punto 3).

	Dove stanno (#432): con il risultato in vista la pila parte dentro la finestra della pagina e non ne copre i comandi; al
	telefono col foglio chiuso sta sotto la testata della chat; il posto lo misura `postoDegliAvvisi` e lo dice il foglio.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import {
		dentroSfumatura,
		gestoRecente,
		ordineDelTab,
		posizioniDellaPila,
		postoDegliAvvisi,
		riservaDegliAvvisi,
		rimettiIlFuoco,
		seguiIlGesto,
		seguiIlPuntatore,
		spostamentoDellaCarta
	} from '../../aspetto/avviso';
	import { rigaDellaCasa } from '../../aspetto/avviso-riga.svelte';
	import { durata, ridotto } from '../../aspetto/movimento';
	import { quantoMancaAUscire } from '../../aspetto/transizioni';
	import {
		avvisi,
		avvisiAspettano,
		avvisiDaDove,
		togli,
		type Avviso as TipoAvviso
	} from '../../avvisi.svelte';
	import { escPrima } from '../../aspetto/tastiera';
	import AvvisoCarta from './Avviso.svelte';

	let { elencoAperto = false }: { elencoAperto?: boolean } = $props();

	let pila = $state<HTMLElement>();
	/**
	 * Dal più nuovo al più vecchio: il più nuovo sta sul bordo. Chi è nato mentre un menu o un altro avviso sta ancora uscendo dal suo posto non c'è
	 * finché quello non ha finito (`attesa`, avvisi.svelte.ts): entra dopo, mai insieme (giudizio dell'app #432, B1 e B2).
	 */
	const inOrdine = $derived(avvisi.filter((a) => !a.attesa && !nellaRiga(a)).reverse());
	/** L'avviso fermo nella forma stretta della casa è una riga della casa (#436, punto 3), non una carta della pila. */
	function nellaRiga(a: TipoAvviso): boolean {
		return rigaDellaCasa.attiva && !!a.fermo;
	}

	// ---------- Esc (percorso-v1.3): l'ultimo gradino, e l'avviso che ha il fuoco ----------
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
		// il fuoco torna dov'era prima di entrare, o sul controllo da cui è nato l'avviso, o nel campo (punto 4)
		rimettiIlFuoco(qui);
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

	/** Quando la pila avrà finito di muoversi (`performance.now()`): chi nasce adesso aspetta (#436, punto 1: mai una carta che passa sopra un'altra). */
	let pilaFermaAlle = 0;
	/**
	 * La pila del disegno (cartella.js, impila): ognuno spostato di quanto sono alti quelli più nuovi, più il passo. Chi sta uscendo conta ancora e
	 * non si muove: tiene il suo posto, dov'è, finché non è uscito del tutto (`data-esce="finito"`), così né quelli sotto salgono mentre sfuma né lui
	 * scivola in un posto che si è liberato sopra (due × in fretta: il secondo sfumava salendo di 34 px). Dal più nuovo al più vecchio (la chiave è
	 * crescente): un avviso che esce resta nel documento nel suo posto, e quello nuovo sta in cima.
	 *
	 * Col movimento pieno le carte che cambiano posto scivolano (`--t-medio`, il foglio); con meno movimento no: cambiano posto di colpo dentro una
	 * sfumatura (#436, punto 2). Dice quando la pila avrà finito (`pilaFermaAlle`) e se si è allontanata dal bordo («giu»: fa posto a chi arriva).
	 */
	function impila(daScorrimento = false): void {
		if (!pila) return;
		postoDegliAvvisi(document.documentElement, { daScorrimento });
		const verso =
			elencoAperto || document.documentElement.hasAttribute('data-avvisi-in-basso') ? -1 : 1;
		const mosse = posizioniDellaPila(pila, verso).filter(
			({ el, y }) => Math.abs(y - spostamentoDellaCarta(el)) > 0.5
		);
		if (!mosse.length) return;
		// chi non si vede ancora (sta per entrare) prende il suo posto senza muoversi: non c'è niente da far scivolare
		const visibili = mosse.filter(({ el }) => !el.hasAttribute('data-in-arrivo'));
		for (const { el, y } of mosse)
			if (el.hasAttribute('data-in-arrivo')) el.style.translate = `0 ${y}px`;
		if (!visibili.length) return;
		const muovi = (): void => {
			for (const { el, y } of visibili) el.style.translate = `0 ${y}px`;
		};
		if (ridotto())
			pilaFermaAlle =
				performance.now() +
				dentroSfumatura(
					visibili.map((m) => m.el),
					muovi
				);
		else {
			muovi();
			pilaFermaAlle = performance.now() + durata('--t-medio');
		}
	}
	/** Qualcosa sta ancora uscendo (ha cominciato e non ha finito): chi nasce adesso aspetta che abbia finito, anche se il suo tempo dice che è già ora. */
	const staUscendo = (): boolean => !!pila?.querySelector('.avviso[data-esce=""]');
	/**
	 * Quanto aspettare prima che nasca un avviso: ciò che manca a chi esce (`quantoMancaAUscire`), un fotogramma finché uno è ancora nel documento, e
	 * quanto manca a che la pila sia ferma (#436, punto 1) e a che la chat abbia fatto posto all'avviso fermo (#441, punto 7). La riga della casa non
	 * sta nella pila: non aspetta niente.
	 */
	const quantoAspettare = (a: TipoAvviso): number =>
		nellaRiga(a)
			? 0
			: Math.max(
					quantoMancaAUscire(),
					staUscendo() ? 16 : 0,
					Math.max(0, pilaFermaAlle - performance.now()),
					Math.max(0, riservaDegliAvvisi.ferma - performance.now())
				);
	/** Chi esce ha finito: il suo posto si libera e quelli sotto salgono, salvo che un avviso nuovo lo aspetti (entrando, rifà la pila lui, una volta sola). */
	function uscito(avviso: HTMLElement): void {
		avviso.setAttribute('data-esce', 'finito');
		if (!avvisi.some((a) => a.attesa && !nellaRiga(a))) impila();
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
		void tick().then(() => impila());
	});
	// Il posto segue la pagina: la forma che cambia, la finestra che si ridimensiona, la misura del testo, il risultato che si apre e si
	// chiude (il foglio del telefono, «Mostra solo la chat»). Solo se c'è un avviso in vista.
	onMount(() => {
		let fotogramma = 0;
		// #396: il campo cambia altezza anche da sé (al telefono col testo grande «Ferma» fa andare la riga a capo mentre l'AI lavora, e la riga torna una
		// quando il turno finisce): l'avviso fermo, che sta sopra il campo, ne segue la cima. Solo con l'avviso in basso: negli altri posti il campo non conta.
		let campoOsservato: Element | null = null;
		const osservaCampo = new ResizeObserver(() => {
			if (document.documentElement.hasAttribute('data-avvisi-in-basso')) rimpila();
		});
		const seguiIlCampo = (): void => {
			const campo = document.querySelector('.conversazione__campo');
			if (campo === campoOsservato) return;
			if (campoOsservato) osservaCampo.unobserve(campoOsservato);
			campoOsservato = campo;
			if (campo) osservaCampo.observe(campo);
		};
		const rimpila = (): void => {
			cancelAnimationFrame(fotogramma);
			fotogramma = requestAnimationFrame(() => {
				seguiIlCampo();
				// anche senza carte in pila: il posto di prima (in basso, con il suo margine sopra il campo) non resta quando l'avviso fermo è diventato la riga
				// della casa e la scena è cambiata (#441, B-app1)
				const radice = document.documentElement;
				if (
					pila?.querySelector('.avviso:not([data-esce])') ||
					radice.hasAttribute('data-avvisi-in-basso') ||
					radice.hasAttribute('data-avvisi-sotto')
				)
					impila();
			});
		};
		seguiIlCampo();
		const osservaRadice = new MutationObserver(rimpila);
		osservaRadice.observe(document.documentElement, {
			attributes: true,
			attributeFilter: [
				'data-senza-risultato',
				'data-stretta',
				'data-scena',
				'data-prima-domanda',
				'data-misura'
			]
		});
		const osservaRisultato = new MutationObserver(rimpila);
		osservaRisultato.observe(document.body, {
			attributes: true,
			subtree: true,
			attributeFilter: ['data-aperta', 'hidden']
		});
		addEventListener('forma', rimpila);
		addEventListener('resize', rimpila);
		// #441: con un avviso fermo il posto si rimisura anche scorrendo: la testata «in vista» (intera) dipende da dove è scorsa la finestra, e la finestra
		// si porta da sé sull'ultima richiesta dopo che l'avviso ha scelto il suo posto. Ma a scorrimento finito, non a metà gesto (giudizio dell'app, m-app2): la
		// carta resta dov'è finché la finestra si muove (`--t-breve` senza uno scorrimento), poi cambia lato dentro la sua sfumatura; a metà gesto cambiava posto
		// con la carta piena e passava sopra «Guarda la pagina» e i comandi del turno. La chat non scorre per lui (`daScorrimento`)
		let attesaScorrimento: ReturnType<typeof setTimeout> | undefined;
		const rimpilaScorrendo = (): void => {
			clearTimeout(attesaScorrimento);
			attesaScorrimento = setTimeout(() => {
				if (pila?.querySelector('.avviso[data-fermo]:not([data-esce])')) impila(true);
			}, durata('--t-breve'));
		};
		document.addEventListener('scroll', rimpilaScorrendo, { capture: true, passive: true });
		const smettiDiSeguire = seguiIlPuntatore();
		// il controllo del gesto da cui nasce un avviso (la voce di un menu, un comando): col Tab l'avviso viene subito dopo di lui (#436, punto 7)
		const smettiDiSeguireIlGesto = seguiIlGesto();
		const smettiDiDireDaDove = avvisiDaDove(gestoRecente);
		const tab = (e: KeyboardEvent): void => {
			if (pila) ordineDelTab(e, pila);
		};
		document.addEventListener('keydown', tab, true);
		// la logica aspetta, per un avviso nato mentre un menu o un altro avviso sta uscendo dal suo posto, che abbia finito di uscire (`attesa`, avvisi.svelte.ts)
		const smettiDiAspettare = avvisiAspettano(quantoAspettare);
		return () => {
			smettiDiAspettare();
			cancelAnimationFrame(fotogramma);
			osservaRadice.disconnect();
			osservaRisultato.disconnect();
			osservaCampo.disconnect();
			removeEventListener('forma', rimpila);
			removeEventListener('resize', rimpila);
			clearTimeout(attesaScorrimento);
			document.removeEventListener('scroll', rimpilaScorrendo, { capture: true });
			smettiDiSeguire();
			smettiDiSeguireIlGesto();
			smettiDiDireDaDove();
			document.removeEventListener('keydown', tab, true);
		};
	});
</script>

<svelte:window onkeydowncapture={escNellAvviso} onkeydown={escUltimo} />

<div class="avvisi" bind:this={pila} role="status" aria-live="polite">
	{#each inOrdine as a (a.id)}
		<AvvisoCarta {a} onUscito={uscito} />
	{/each}
</div>
