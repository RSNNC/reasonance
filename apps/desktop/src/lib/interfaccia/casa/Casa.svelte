<!--
	La casa (design system, componenti/casa.css): una chat nuova, ancora vuota, nella stessa finestra del lavoro. Il saluto
	con l'ora del dispositivo, che cosa si fa qui, tre esempi di lavori diversi che riempiono il campo senza mandarlo.

	La casa col progetto (#426): se la chat ha già la sua cartella, a destra c'è il risultato del progetto e gli esempi parlano
	del progetto (se ha una pagina o un sito; nella cartella vuota restano quelli di sempre, per cominciare da zero). Al
	telefono e nella finestra stretta, dove il risultato non è in vista, sopra il saluto c'è il progetto in figurina: della
	famiglia delle tessere di «I tuoi progetti», col suo nome e il suo stato, e un tocco apre «La pagina».
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import type { NomeIcona } from '../../aspetto/icone';
	import { durata, ridotto, spostamento, token } from '../../aspetto/movimento';
	import { aggiornaGliEsempi, tieniGliEsempi } from '../../aspetto/esempi';
	import { rigaDellaCasa } from '../../aspetto/avviso-riga.svelte';
	import {
		postiCheRestano,
		progettiDopo,
		progettiPrima,
		scivolaDa,
		senzaBarraPerUnPo,
		type ProgettiPrima
	} from '../../aspetto/passaggi';
	import { avvisi } from '../../avvisi.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import AvvisoCarta from '../avvisi/Avviso.svelte';
	import { composerDraft } from '../../chat/composerDraft.svelte';
	import { annuncia } from '../../annunci.svelte';
	import { miniature } from '../../lavoro/miniature.svelte';
	import type { EsempiDellaCasa, StatoProgetto } from '../../lavoro/progetto';
	import { m } from '../../paraglide/messages.js';

	let {
		ai,
		esempi = 'generici',
		progetto,
		onApriPagina
	}: {
		ai: string;
		/** Quali esempi: quelli di sempre, quelli sul progetto, o ancora nessuno (si sta cercando che cosa c'è nella cartella). */
		esempi?: EsempiDellaCasa;
		/**
		 * La casa col progetto (#426): il nome della cartella, la sua cartella (per la foto) e che cosa c'è da mostrare; con una cartella di
		 * documenti (#436) anche quanti ne ha.
		 */
		progetto?:
			{ nome: string; cartella: string; stato: StatoProgetto; documenti?: number } | undefined;
		/** Il tocco sulla figurina apre «La pagina» (al telefono e nella finestra stretta). */
		onApriPagina?: ((e: Event) => void) | undefined;
	} = $props();

	const ora = new Date().getHours();
	const saluto =
		ora >= 5 && ora < 12
			? m.casa_saluto_mattina()
			: ora >= 12 && ora < 18
				? m.casa_saluto_pomeriggio()
				: m.casa_saluto_sera();
	const GENERICI = [
		{
			nome: m.casa_esempio_negozio_nome,
			testo: m.casa_esempio_negozio_testo
		},
		{
			nome: m.casa_esempio_foto_nome,
			testo: m.casa_esempio_foto_testo
		},
		{
			nome: m.casa_esempio_conti_nome,
			testo: m.casa_esempio_conti_testo
		}
	];
	/** Sul progetto (#426, parole.md): spiegare, cambiare, aggiungere. Stessa forma di quelli di sempre: il nome è il pulsante, il testo va nel campo. */
	const DEL_PROGETTO = [
		{
			nome: m.casa_esempio_progetto_spiega_nome,
			testo: m.casa_esempio_progetto_spiega_testo
		},
		{
			nome: m.casa_esempio_progetto_colori_nome,
			testo: m.casa_esempio_progetto_colori_testo
		},
		{
			nome: m.casa_esempio_progetto_contatti_nome,
			testo: m.casa_esempio_progetto_contatti_testo
		}
	];
	/** Sui documenti (#436, parole-definitive.md): riassumere, confrontare, rispondere. Il riquadro dice l'azione, il campo la richiesta intera. */
	const DEI_DOCUMENTI = [
		{
			nome: m.casa_esempio_documenti_riassumi_nome,
			testo: m.casa_esempio_documenti_riassumi_testo
		},
		{
			nome: m.casa_esempio_documenti_confronta_nome,
			testo: m.casa_esempio_documenti_confronta_testo
		},
		{
			nome: m.casa_esempio_documenti_risposta_nome,
			testo: m.casa_esempio_documenti_risposta_testo
		}
	];
	const ESEMPI = $derived(
		esempi === 'progetto' ? DEL_PROGETTO : esempi === 'documenti' ? DEI_DOCUMENTI : GENERICI
	);
	function esempio(testo: string): void {
		composerDraft.set(testo);
		annuncia(m.casa_esempio_annuncio());
	}

	// La lista non sceglie finché non si sa che cosa c'è nella cartella: tiene il suo posto (nascosta, senza essere letta né raggiunta
	// con Tab) e, quando lo sa, sfuma (dissolvenza dei token): non mostra una lista per cambiarla un istante dopo.
	let elenco = $state<HTMLElement>();
	let eraInAttesa = untrack(() => esempi === 'attesa');
	$effect(() => {
		const attesa = esempi === 'attesa';
		const el = elenco;
		if (eraInAttesa && !attesa && el && typeof el.animate === 'function')
			el.animate([{ opacity: 0 }, { opacity: 1 }], {
				duration: durata('--t-dissolvenza', el),
				easing: token('--curva-dissolvenza', el) || 'ease'
			});
		eraInAttesa = attesa;
	});

	// ---------- La casa riparte dall'inizio, sempre (#441, giudizio dell'app B-app1) ----------
	// Col testo grande scorre tutta la finestra (`.app__corpo`), e il lavoro l'ha lasciata scorsa fino all'ultima richiesta. Tornando alla casa (un invio, poi
	// «Nuova chat» o Ctrl N) la finestra aveva ancora il posto riservato all'avviso fermo (`--avvisi-riserva`, il margine sopra il campo): la pagina era più lunga
	// di quanto ci vuole, lo scorrimento restava a metà (183-226 px) e la testata fuori dalla vista; finito il posto, lo scorrimento non torna da sé. La casa è una
	// pagina che si comincia a leggere dall'alto: appena nasce la finestra torna in cima, e ancora al fotogramma dopo (quando il lavoro che se ne va ha lasciato
	// il suo posto).
	onMount(() => {
		const corpo = document.querySelector<HTMLElement>('.app__corpo');
		const inCima = (): void => {
			if (corpo && corpo.scrollTop !== 0) corpo.scrollTo({ top: 0, behavior: 'instant' });
		};
		inCima();
		const fotogramma = requestAnimationFrame(() => {
			inCima();
			requestAnimationFrame(inCima);
		});
		return () => cancelAnimationFrame(fotogramma);
	});

	// ---------- La riga dell'avviso fermo (#436, punto 3) ----------
	// Nella forma stretta, con la casa in vista, un avviso fermo («Le chat non si salvano sul disco», l'aggiornamento) non sta sopra la casa, dove
	// copriva per sempre la tessera del progetto: è una riga in cima alla colonna, prima della tessera. È lo stesso avviso, con la sua ×, il suo
	// comando e il suo segno a sinistra; scorre con la casa. Entra dopo che la casa gli ha fatto posto (le parti scivolano: `--t-colonne`; con meno
	// movimento sfumano) ed esce prima che la casa si richiuda; gli esempi che non stanno più sfumano via (#436, I2).
	$effect(() => {
		rigaDellaCasa.attiva = ui.stretta;
		return () => {
			rigaDellaCasa.attiva = false;
		};
	});
	const righe = $derived(rigaDellaCasa.attiva ? avvisi.filter((a) => !a.attesa && a.fermo) : []);
	/** Dov'erano le parti della colonna (la tessera compresa: la riga spinge anche lei), per farle scivolare al posto nuovo. */
	const postiDellaColonna = (): Map<Element, number> =>
		new Map(
			[...(document.querySelector('#casa-inizio')?.children ?? [])]
				.filter((el) => (el as HTMLElement).offsetParent !== null && !el.matches('.avviso'))
				.map((el) => [el, el.getBoundingClientRect().top] as const)
		);
	let righeViste = untrack(() => righe.length);
	let postiPrima: Map<Element, number> | null = null;
	let progettiDiPrima: ProgettiPrima | null = null;
	$effect.pre(() => {
		const n = righe.length;
		untrack(() => {
			if (n > righeViste) {
				postiPrima = postiDellaColonna();
				progettiDiPrima = progettiPrima();
			}
		});
	});
	$effect(() => {
		const n = righe.length;
		untrack(() => {
			const cresce = n > righeViste;
			righeViste = n;
			if (!cresce || !postiPrima) return;
			const prima = postiPrima;
			const progettiPrimaDi = progettiDiPrima;
			postiPrima = null;
			progettiDiPrima = null;
			// gli esempi si rifanno prima di misurare, non a metà dello scivolo
			aggiornaGliEsempi(true);
			// #441: se la colonna non ci sta più, «I tuoi progetti» scivolano sotto il campo (la finestra scorre)
			if (progettiPrimaDi) progettiDopo(progettiPrimaDi);
			senzaBarraPerUnPo(durata('--t-colonne'));
			scivolaDa(prima);
		});
	});
	/** La riga è uscita del tutto: la casa si richiude, e le parti scivolano al posto che si è liberato. */
	async function rigaUscita(): Promise<void> {
		const prima = postiDellaColonna();
		const progettiDiPrima = progettiPrima();
		await tick();
		await new Promise((ok) => requestAnimationFrame(ok));
		aggiornaGliEsempi(true);
		progettiDopo(progettiDiPrima);
		scivolaDa(prima);
	}

	// ---------- Il progetto in figurina (telefono e finestra stretta) ----------
	/** Che cosa dice lo stato, una volta sola, sotto il nome (parole.md, 6-9): `cerca` non dice niente (la figurina aspetta). */
	const STATO: Record<StatoProgetto, () => string> = {
		cerca: () => '',
		sito: m.casa_progetto_stato_sito,
		documenti: () =>
			progetto?.documenti === 1
				? m.casa_progetto_stato_documenti_uno()
				: m.casa_progetto_stato_documenti_altri({ n: progetto?.documenti ?? 0 }),
		avviabile: m.casa_progetto_stato_avviabile,
		pagina: m.casa_progetto_stato_pagina,
		vuota: m.casa_progetto_stato_vuota
	};
	/** La figura: la pagina in piccolo se il sito è acceso (la foto che si è presa, se c'è); se è spento o non c'è una pagina, la figura vuota col suo segno. */
	const SEGNO: Record<StatoProgetto, NomeIcona> = {
		cerca: 'occhio',
		sito: 'occhio',
		avviabile: 'spegni',
		pagina: 'spegni',
		documenti: 'cartella',
		vuota: 'cartella'
	};
	const foto = $derived(
		progetto && progetto.stato === 'sito' ? miniature.di(progetto.cartella) : undefined
	);
	const detto = $derived(progetto ? STATO[progetto.stato]() : '');
	/** Una cartella di documenti (#436): la tessera apre «La cartella», non «La pagina». */
	const perLaCartella = $derived(progetto?.stato === 'documenti');

	// Col sito acceso, finché l'app non ha la foto della pagina (la prende quando il sito si vede in grande), la figurina è la riga: niente riquadro vuoto che
	// contraddica «La pagina, com'è adesso» (giudizio dell'app M2, percorso v1.8.31, `[data-senza-foto]`). Quando la foto c'è, se la figurina si vede, la riga
	// sfuma via (`--t-breve`) e arriva la figurina con la pagina come al suo arrivo (`--t-entrata`); la colonna scivola. Dove la figurina non si vede (il
	// computer, sotto il foglio) o resta la riga lo stesso (schermo basso, testo grande) il cambio è subito.
	const senzaFoto = $derived(!!progetto && progetto.stato === 'sito' && !foto);
	let rigaVista = $state(untrack(() => senzaFoto));
	let figurinaEl = $state<HTMLElement>();
	$effect(() => {
		const ora = senzaFoto;
		untrack(() => {
			if (ora === rigaVista) return;
			if (ora) rigaVista = true;
			else void fotoArriva();
		});
	});
	async function fotoArriva(): Promise<void> {
		const el = figurinaEl;
		const figura = el?.querySelector<HTMLElement>('.tessera__figura');
		if (!el || !figura || el.offsetParent === null || typeof el.animate !== 'function') {
			rigaVista = false;
			return;
		}
		// col sito senza foto la figura è nascosta dalla riga: si guarda se lo sarebbe lo stesso (schermo basso, testo grande: lì la riga resta con la foto)
		el.removeAttribute('data-senza-foto');
		const resta = getComputedStyle(figura).display === 'none';
		el.setAttribute('data-senza-foto', '');
		if (resta) {
			rigaVista = false;
			return;
		}
		senzaBarraPerUnPo(durata('--t-breve', el) + durata('--t-entrata', el) * 2);
		const via = el.animate([{ opacity: 1 }, { opacity: 0 }], {
			duration: durata('--t-breve', el),
			easing: token('--curva-sfuma-via', el) || 'ease',
			fill: 'forwards'
		});
		await via.finished.then(() => undefined).catch(() => undefined);
		const prima = postiCheRestano();
		rigaVista = false;
		await tick();
		via.cancel();
		scivolaDa(prima);
		const E = durata('--t-entrata', el);
		el.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: E,
			easing: token('--curva-dissolvenza', el) || 'ease',
			fill: 'backwards'
		});
		if (!ridotto())
			el.animate(
				[
					{ transform: `translateY(${spostamento('--spostamento-entrata', el)}px)` },
					{ transform: 'none' }
				],
				{ duration: E, easing: token('--curva-entrata', el) || 'ease' }
			);
	}
</script>

<!-- gli esempi sono quanti ne stanno interi sopra il campo (`aspetto/esempi.ts`, #434): si rifà quando cambiano gli esempi o la figurina -->
<section
	class="casa__inizio"
	id="casa-inizio"
	aria-labelledby="casa-saluto"
	use:tieniGliEsempi={{
		esempi,
		rigaVista,
		stato: progetto?.stato,
		documenti: perLaCartella,
		righe: righe.length
	}}
>
	{#each righe as a (a.id)}
		<AvvisoCarta {a} riga onUscito={rigaUscita} />
	{/each}
	{#if progetto}
		<!-- visibile solo dove il risultato non è in vista (casa.css, `.tessera--progetto`); apre il foglio «La pagina».
		     #441, punto 6: una cartella di documenti è la riga col segno della cartella a ogni misura (`data-documenti`), come la tessera senza foto:
		     la miniatura del primo documento (#436) chiedeva all'app di disegnare PDF e Word in piccolo, l'icona nel riquadro era un riquadro vuoto alto 140 px -->
		<button
			type="button"
			class="tessera tessera--progetto"
			data-tessera-progetto
			data-stato={progetto.stato}
			data-senza-foto={rigaVista ? '' : undefined}
			data-documenti={perLaCartella ? '' : undefined}
			bind:this={figurinaEl}
			style:visibility={progetto.stato === 'cerca' ? 'hidden' : undefined}
			inert={progetto.stato === 'cerca' || undefined}
			aria-label={(perLaCartella ? m.casa_progetto_apri_cartella : m.casa_progetto_apri)({
				cartella: progetto.nome,
				stato: detto
			})}
			onclick={(e) => onApriPagina?.(e)}
		>
			{#if foto}
				<span class="tessera__figura" aria-hidden="true"><img src={foto} alt="" /></span>
			{:else}
				<span class="tessera__figura tessera__figura--apri" aria-hidden="true"
					><Icona nome={SEGNO[progetto.stato]} grande /></span
				>
			{/if}
			<Icona nome={perLaCartella ? 'cartella' : 'occhio'} classe="tessera__segno" />
			<b>{progetto.nome}</b>
			<span>{detto}</span>
		</button>
	{/if}
	<p class="casa__saluto" id="casa-saluto">{saluto}</p>
	<p class="casa__domanda">
		{m.casa_domanda({ ai })}
	</p>
	<div class="casa__esempi">
		<p class="casa__etichetta" id="esempi-titolo">{m.casa_per_cominciare()}</p>
		<ul
			aria-labelledby="esempi-titolo"
			bind:this={elenco}
			data-esempi={esempi}
			style:visibility={esempi === 'attesa' ? 'hidden' : undefined}
			inert={esempi === 'attesa' || undefined}
		>
			<!-- i tre riquadri restano dove sono: nei passaggi cambiano solo le parole dentro (percorso v1.8.31, `.esempio__nome`), perciò per posizione e non per nome -->
			{#each ESEMPI as e, i (i)}
				<li>
					<button type="button" class="esempio" onclick={() => esempio(e.testo())}
						><span class="esempio__nome">{e.nome()}</span></button
					>
				</li>
			{/each}
		</ul>
	</div>
</section>

<style>
	/* la foto vera dell'anteprima riempie la figurina, dall'alto (come nelle tessere di «I tuoi progetti») */
	.tessera__figura img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: top;
	}
</style>
