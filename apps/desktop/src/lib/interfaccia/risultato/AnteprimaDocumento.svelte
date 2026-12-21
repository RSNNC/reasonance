<!--
	L'anteprima da guardare di un PDF, di un foglio o di un CSV, sotto «Apri con il programma del computer» (design system,
	componenti/cartella.css `.fuori__anteprima`, luoghi `#curriculum-docx` e `#spese-foglio`; D13, D20; funzione #388): la
	didascalia, e la pagina bianca con ciò che il file contiene. Si guarda soltanto; per lavorarci si apre il file con il
	programma del computer. I file sono di chiunque: il lato Rust controlla tipo e misura (`anteprime.rs`) e porta alla
	schermata solo ciò che sta nei limiti; ciò che non ci sta, o non si legge, lo dice una frase e resta il programma del
	computer.

	- **PDF**: pdf.js disegna le pagine su una tela (`file/pdf.ts`), una alla volta mentre si scorre (le prime 30, le lontane si
	  liberano), con il testo di ogni pagina per il lettore di schermo.
	- **Foglio e CSV**: la tabella (la prima riga è l'intestazione), le prime 500 righe e 40 colonne; un foglio con più schede
	  ha i suoi segmenti.
	La finestra dell'anteprima scorre da sé (una barra sola, #436 punto 14): da tastiera con il fuoco. Le misure sono quelle del foglio del disegno.
-->
<script lang="ts">
	import { annuncia } from '../../annunci.svelte';
	import { durata, ridotto, token } from '../../aspetto/movimento';
	import Segmenti from '../../aspetto/Segmenti.svelte';
	import {
		byteDelDocumento,
		motivo,
		tabelle,
		tipoAnteprima,
		type Tabelle
	} from '../../file/anteprima';
	import { nomeDi } from '../../file/apri';
	import type { PdfAperto } from '../../file/pdf';
	import { m } from '../../paraglide/messages.js';
	import { getLocale } from '../../paraglide/runtime.js';

	let { base, rel }: { base: string; rel: string } = $props();

	const tipo = $derived(tipoAnteprima(rel));
	const nome = $derived(nomeDi(rel));
	const numero = (n: number) => n.toLocaleString(getLocale());

	type Stato = 'attesa' | 'pronta' | 'errore';
	let stato = $state<Stato>('attesa');
	let errore = $state('');
	let figura = $state<HTMLElement>();

	// ---------- che cosa si è caricato ----------
	let dati = $state<Tabelle | null>(null);
	let scheda = $state(0);
	let pdf = $state<PdfAperto | null>(null);
	let proporzioni = $state<number[]>([]);
	let testi = $state<string[]>([]);
	/** Word: la pagina della cornice isolata (`file/word.ts`) e se il documento era più lungo di ciò che si mostra. */
	let parola = $state<{ pagina: string; troncato: boolean } | null>(null);

	// ---------- Word: l'altezza del documento, dove il pannello scorre e la cornice non deve (#436, punto 14) ----------
	// Sotto l'altezza utile del disegno (`cartella.css`, `.lettore__corpo--anteprima`) il riquadro non scorre più: è alto quanto il suo contenuto e scorre il
	// pannello, una barra sola. Il Word sta in una cornice isolata, senza script e con l'origine opaca (`sanifica.ts`): da fuori non si sa quanto è alto il suo
	// documento. Lo si misura in una seconda cornice nascosta, con lo stesso documento e la stessa larghezza, a cui è concesso soltanto di essere letta da qui
	// (`sandbox="allow-same-origin"`, senza `allow-scripts`: non può eseguire niente, e la sua CSP vieta gli script): se ne legge l'altezza e basta. Dove il
	// riquadro scorre da sé (altezza utile) la cornice è alta quanto lui e il suo documento scorre dentro: la misura non serve.
	let cornice = $state<HTMLElement>();
	let cornicePagina = $state<HTMLIFrameElement>();
	let misuratore = $state<HTMLIFrameElement>();
	/** Il riquadro non scorre (il pannello è basso): la cornice è alta quanto il documento. */
	let cornicePiena = $state(false);
	let altoDocumento = $state<number | null>(null);
	let larghezzaCornice = $state(0);
	function misura(): void {
		const doc = misuratore?.contentDocument;
		if (!doc?.documentElement) return;
		altoDocumento = Math.ceil(doc.documentElement.getBoundingClientRect().height);
	}
	$effect(() => {
		const riquadro = cornice;
		const frame = cornicePagina;
		if (!riquadro || !frame) return;
		let fotogramma = 0;
		const guarda = (): void => {
			cancelAnimationFrame(fotogramma);
			fotogramma = requestAnimationFrame(() => {
				// il foglio dice quale dei due modi vale adesso: `overflow: visible` è il riquadro che non scorre, `auto` quello che scorre da sé
				cornicePiena = getComputedStyle(riquadro).overflowY === 'visible';
				larghezzaCornice = frame.clientWidth;
				// dopo che la cornice di misura ha preso la larghezza nuova e ha ridisegnato il testo
				requestAnimationFrame(misura);
			});
		};
		const o = new ResizeObserver(guarda);
		o.observe(riquadro);
		o.observe(frame);
		guarda();
		return () => {
			o.disconnect();
			cancelAnimationFrame(fotogramma);
		};
	});

	let giro = 0;
	let chiudiPdf: (() => void) | undefined;
	function libera(): void {
		giro++;
		chiudiPdf?.();
		chiudiPdf = undefined;
		for (const c of compiti.values()) c.annulla();
		compiti.clear();
		osservatore?.disconnect();
		osservatore = undefined;
		dati = null;
		pdf = null;
		parola = null;
		altoDocumento = null;
		scheda = 0;
		proporzioni = [];
		testi = [];
	}

	$effect(() => {
		const dir = base;
		const file = rel;
		const t = tipo;
		libera();
		stato = 'attesa';
		errore = '';
		if (!t) return;
		const mio = giro;
		void (async () => {
			try {
				if (t === 'foglio') {
					const d = await tabelle(dir, file);
					if (mio !== giro) return;
					dati = d;
				} else if (t === 'word') {
					const byte = await byteDelDocumento(dir, file);
					if (mio !== giro) return;
					const { rendiWord } = await import('../../file/word');
					const r = await rendiWord(byte, {
						fondo: token('--sito-fondo'),
						testo: token('--sito-testo'),
						barra: token('--c-linea-forte'),
						carattere: token('--font'),
						margine: 0
					});
					if (mio !== giro) return;
					parola = r;
				} else if (t === 'pdf') {
					const byte = await byteDelDocumento(dir, file);
					if (mio !== giro) return;
					const { apriPdf } = await import('../../file/pdf');
					const aperto = await apriPdf(byte);
					if (mio !== giro) return aperto.chiudi();
					chiudiPdf = () => aperto.chiudi();
					pdf = aperto;
					proporzioni = Array(aperto.mostrate).fill(aperto.proporzione);
					testi = Array(aperto.mostrate).fill('');
				}
				stato = 'pronta';
				annuncia(m.risultato_anteprima_pronta({ nome: nomeDi(file) }));
			} catch (e) {
				if (mio !== giro) return;
				errore = await spiega(t, e);
				if (mio !== giro) return;
				stato = 'errore';
				annuncia(m.risultato_anteprima_non_riesco_nome({ nome: nomeDi(file) }));
			}
		})();
		return libera;
	});

	/**
	 * Il rifiuto del lato Rust è già una frase (arriva come testo); l'errore di una libreria (pdf.js, docx-preview, JSZip) ha
	 * messaggi in inglese da programmatore: ognuna ha la sua frase.
	 */
	async function spiega(t: string, e: unknown): Promise<string> {
		if (typeof e === 'string') return motivo(e);
		if (t === 'pdf') return (await import('../../file/pdf')).frase(e);
		if (t === 'word') return (await import('../../file/word')).frase(e);
		return motivo(e);
	}

	// il foglio e la sua nota sui limiti
	const foglio = $derived(dati?.fogli[scheda]);
	const colonne = $derived(Math.max(0, ...(foglio?.righe.map((r) => r.length) ?? [])));
	const intestazione = $derived(foglio?.righe[0] ?? []);
	const corpoTabella = $derived(foglio?.righe.slice(1) ?? []);
	const nota = $derived.by(() => {
		if (!foglio || !dati) return '';
		const pezzi: string[] = [];
		if (foglio.righeTotali > foglio.righe.length)
			pezzi.push(
				m.risultato_anteprima_prime_righe({
					n: numero(foglio.righe.length),
					totale: numero(foglio.righeTotali)
				})
			);
		if (foglio.colonneTotali > colonne)
			pezzi.push(
				m.risultato_anteprima_prime_colonne({
					n: numero(colonne),
					totale: numero(foglio.colonneTotali)
				})
			);
		if (dati.fogliTotali > dati.fogli.length)
			pezzi.push(
				m.risultato_anteprima_prime_schede({
					n: numero(dati.fogli.length),
					totale: numero(dati.fogliTotali)
				})
			);
		if (dati.formuleSenzaRisultato)
			pezzi.push(
				(dati.formuleSenzaRisultato === 1
					? m.risultato_anteprima_formula_una
					: m.risultato_anteprima_formule_molte)({ n: numero(dati.formuleSenzaRisultato) })
			);
		if (pezzi.length) pezzi.push(m.risultato_anteprima_il_resto());
		return pezzi.join(' ');
	});
	const etichettaTabella = $derived(
		foglio?.nome
			? m.risultato_anteprima_di_scheda({ nome, scheda: foglio.nome })
			: m.risultato_anteprima_di({ nome })
	);

	// ---------- le pagine del PDF: si disegnano quando si avvicinano, si liberano quando si allontanano ----------
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità del disegno, non stato da mostrare
	const compiti = new Map<number, { annulla(): void }>();
	let osservatore: IntersectionObserver | undefined;
	let scorre = $state<HTMLElement>();
	const tele: Record<number, HTMLCanvasElement | undefined> = {};
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità del disegno, non stato da mostrare
	const disegnate = new Set<number>();

	function disegna(n: number): void {
		const tela = tele[n];
		const aperto = pdf;
		if (!tela || !aperto || compiti.has(n) || disegnate.has(n)) return;
		const larghezza = Math.max(1, tela.parentElement?.clientWidth ?? 1);
		const c = aperto.disegna(n, tela, larghezza);
		compiti.set(n, c);
		c.fatto
			.then(() => {
				disegnate.add(n);
				tela.dataset.disegnata = '';
				proporzioni[n - 1] = tela.height / tela.width;
				void aperto
					.testo(n)
					.then((t) => (testi[n - 1] = t))
					.catch(() => {});
			})
			.catch((e: unknown) => {
				// una pagina che non si disegna resta bianca: le altre vanno avanti
				console.warn(`[Anteprima] la pagina ${n} non si disegna:`, e);
			})
			.finally(() => compiti.delete(n));
	}
	function togli(n: number): void {
		compiti.get(n)?.annulla();
		const tela = tele[n];
		if (tela && disegnate.delete(n)) {
			// libera la memoria della tela: la pagina si ridisegna quando torna vicina
			tela.width = 1;
			tela.height = 1;
			delete tela.dataset.disegnata;
		}
	}
	/** La tela di una pagina: si tiene da parte per disegnarla (un'azione, non `bind:this`: `tele` non è stato reattivo). */
	function tela(nodo: HTMLCanvasElement, n: number) {
		tele[n] = nodo;
		return {
			destroy() {
				delete tele[n];
			}
		};
	}
	/** Un'azione per ogni pagina: si segue con l'osservatore del PDF. */
	function pagina(nodo: HTMLElement, n: number) {
		nodo.dataset.n = String(n);
		osservatore?.observe(nodo);
		return {
			destroy() {
				osservatore?.unobserve(nodo);
			}
		};
	}
	// Chi scorre davvero: il riquadro delle pagine, o (sotto l'altezza utile del disegno, dove il riquadro è alto quanto le sue pagine) il pannello (#436, punto 14).
	// L'osservatore delle pagine guarda quello: con la radice sbagliata tutte e 30 le pagine sarebbero «in vista» dentro un riquadro che non scorre.
	let scorrePerDavvero = $state<HTMLElement | null>(null);
	$effect(() => {
		const riquadro = scorre;
		if (!riquadro) return;
		const pannello = riquadro.closest<HTMLElement>('.lettore__corpo');
		const decidi = (): void => {
			scorrePerDavvero =
				pannello && getComputedStyle(riquadro).overflowY === 'visible' ? pannello : riquadro;
		};
		const o = new ResizeObserver(decidi);
		o.observe(riquadro);
		if (pannello) o.observe(pannello);
		decidi();
		return () => o.disconnect();
	});
	$effect(() => {
		if (!pdf || !scorre || !scorrePerDavvero) return;
		const radice = scorrePerDavvero;
		const o = new IntersectionObserver(
			(voci) => {
				for (const v of voci) {
					const n = Number((v.target as HTMLElement).dataset.n);
					if (v.isIntersecting) disegna(n);
					else togli(n);
				}
			},
			// le pagine vicine si preparano prima di arrivare; le lontane (più di due finestre) si liberano
			{ root: radice, rootMargin: '100% 0px' }
		);
		osservatore = o;
		for (const el of scorre.querySelectorAll<HTMLElement>('[data-n]')) o.observe(el);
		return () => {
			o.disconnect();
			if (osservatore === o) osservatore = undefined;
		};
	});

	// la dissolvenza del percorso: l'anteprima arriva con `--t-medio` e `--curva-dissolvenza` (con meno movimento, niente)
	$effect(() => {
		if (stato === 'attesa' || !figura || ridotto()) return;
		figura.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: durata('--t-medio'),
			easing: token('--curva-dissolvenza')
		});
	});
</script>

{#if tipo}
	{#if stato === 'attesa'}
		<div class="fuori" aria-busy="true">
			<p>{m.risultato_anteprima_preparo()}</p>
		</div>
	{:else if stato === 'errore'}
		<div class="fuori" role="status">
			<p>
				{m.risultato_anteprima_non_riesco({ errore })}
			</p>
		</div>
	{:else}
		<figure class="fuori__anteprima" bind:this={figura}>
			<figcaption>
				{m.risultato_anteprima_didascalia()}
			</figcaption>
			{#if foglio}
				{#if dati && dati.fogli.length > 1}
					<Segmenti
						etichetta={m.risultato_anteprima_scheda_del_foglio()}
						scelto={String(scheda)}
						opzioni={dati.fogli.map((f, i) => ({
							valore: String(i),
							nome: f.nome || m.risultato_anteprima_scheda({ n: i + 1 })
						}))}
						onScegli={(v) => (scheda = Number(v))}
					/>
				{/if}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					class="fuori__pagina fuori__pagina--foglio scorre"
					tabindex="0"
					role="region"
					aria-label={etichettaTabella}
				>
					{#if foglio.righe.length}
						<table class="tabella">
							<thead
								><tr
									>{#each intestazione as c, i (i)}<th scope="col"
											>{c}{#if !c}<span class="solo-lettore"
													>{m.risultato_anteprima_colonna({ n: i + 1 })}</span
												>{/if}</th
										>{/each}</tr
								></thead
							>
							<tbody
								>{#each corpoTabella as riga, r (r)}<tr
										>{#each riga as c, i (i)}<td>{c}</td
											>{/each}{#each { length: Math.max(0, colonne - riga.length) } as _, k (k)}<td
											></td>{/each}</tr
									>{/each}</tbody
							>
						</table>
					{:else}
						<p>{m.risultato_anteprima_senza_righe({ nome })}</p>
					{/if}
				</div>
				{#if nota}<p class="nota">{nota}</p>{/if}
			{:else if parola}
				<!-- il documento è di chiunque: va in una cornice isolata (`sandbox` vuoto: niente script, origine opaca, niente moduli né navigazione),
				     con la sua CSP dentro la pagina (`file/sanifica.ts`) -->
				<div class="fuori__pagina cornice" bind:this={cornice}>
					<iframe
						bind:this={cornicePagina}
						title={m.risultato_anteprima_di({ nome })}
						sandbox=""
						referrerpolicy="no-referrer"
						srcdoc={parola.pagina}
						data-alto-documento={altoDocumento ?? undefined}
						style:height={cornicePiena
							? altoDocumento !== null
								? `${altoDocumento}px`
								: 'var(--anteprima-documento-altezza)'
							: undefined}
					></iframe>
				</div>

				{#if parola.troncato}
					<p class="nota">
						{m.risultato_anteprima_inizio()}
					</p>
				{/if}
			{:else if pdf}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					class="fuori__pagina scorre"
					tabindex="0"
					role="region"
					aria-label={m.risultato_anteprima_di({ nome })}
					bind:this={scorre}
				>
					{#each proporzioni as p, i (i)}
						<div
							class="pagina"
							role="group"
							aria-label={m.risultato_anteprima_pagina({ n: i + 1, totale: pdf.pagine })}
							style:aspect-ratio={`1 / ${p}`}
							use:pagina={i + 1}
						>
							<canvas use:tela={i + 1} aria-hidden="true"></canvas>
							{#if testi[i]}<p class="solo-lettore">{testi[i]}</p>{/if}
						</div>
					{/each}
				</div>
				{#if pdf.pagine > pdf.mostrate}
					<p class="nota">
						{m.risultato_anteprima_prime_pagine({
							n: numero(pdf.mostrate),
							totale: numero(pdf.pagine)
						})}
					</p>
				{/if}
			{/if}
		</figure>
		{#if parola}
			<!-- la misura dell'altezza del documento: la stessa pagina in una cornice nascosta (vedi sopra), né vista né raggiungibile -->
			<iframe
				class="misuratore"
				bind:this={misuratore}
				aria-hidden="true"
				tabindex="-1"
				inert
				scrolling="no"
				title=""
				sandbox="allow-same-origin"
				referrerpolicy="no-referrer"
				srcdoc={parola.pagina}
				style:width={larghezzaCornice ? `${larghezzaCornice}px` : undefined}
				onload={() => requestAnimationFrame(misura)}
			></iframe>
		{/if}
	{/if}
{/if}

<style>
	/*
	 * Una cosa sola che scorre (#436, punto 14; il foglio `cartella.css`, `.lettore__corpo--anteprima`): scorre il riquadro della pagina e
	 * non il pannello, dove c'è altezza per un riquadro utile; dove non c'è (il pannello più basso di 30rem) il riquadro è alto quanto ciò
	 * che contiene e scorre il pannello. Il PDF e il foglio lo fanno col foglio del disegno, senza regole nostre: il riquadro ha già
	 * `overflow: auto` (e `visible` sotto i 30rem). Il tabindex e il nome del riquadro restano: si raggiunge col Tab e scorre coi tasti.
	 */
	/* un foglio vero: la tabella scorre con la sua finestra, non da sola, e l'intestazione resta in alto */
	:global(.fuori__pagina--foglio.scorre .tabella) {
		display: table;
		overflow: visible;
		margin: 0;
	}
	:global(.fuori__pagina--foglio.scorre .tabella th) {
		position: sticky;
		top: 0;
		background: var(--sito-fondo);
	}
	/*
	 * Word: dove il riquadro scorre da sé (altezza utile) la cornice è il riquadro: alta quanto lui, il suo documento scorre dentro e il pannello sta
	 * fermo; dove il riquadro non scorre la cornice è alta quanto il documento (misurato, vedi sopra) e scorre il pannello. Sempre una barra sola.
	 */
	.cornice iframe {
		display: block;
		width: 100%;
		height: 100%;
		border: 0;
	}
	/*
	 * la cornice di misura: fuori dalla vista (a destra della finestra, dove il `position: fixed` non allunga ciò che scorre) e dal Tab, alta quanto
	 * la finestra e senza barre, così la sua larghezza è quella del testo della cornice vera
	 */
	.misuratore {
		position: fixed;
		inset-inline-start: 200%;
		top: 0;
		height: 100%;
		border: 0;
		visibility: hidden;
		pointer-events: none;
	}
	.pagina {
		position: relative;
		width: 100%;
		border-bottom: var(--filetto) solid var(--sito-linea);
	}
	.pagina + .pagina {
		margin-top: var(--s-4);
	}
	.pagina canvas {
		display: block;
		width: 100%;
		height: 100%;
	}
	.nota {
		margin: 0;
		font-size: var(--testo-minimo);
		color: var(--c-testo-3);
	}
</style>
