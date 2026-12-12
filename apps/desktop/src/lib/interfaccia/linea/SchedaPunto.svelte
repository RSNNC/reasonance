<!--
	La scheda del punto (design system, componenti/scheda.css, `.scheda`): sale sopra il punto della linea quando ci si
	ferma (mouse) o ci si arriva (Tab, frecce). Dice in parole che cosa è quel punto (l'ora e la richiesta che seguiva) e che
	cosa ha fatto da lì la risposta, e offre «Torna qui». Tornare chiede una conferma, nella scheda stessa, che dice prima
	che cosa cambia e che cosa non torna (P5): «Sì, torna alle …» o «Lascia stare». Al telefono è un foglio che sale dal
	basso, con «Chiudi».

	Chiusa, la scheda sfuma ancora col suo contenuto (non si svuota di colpo): intanto è inerte e nascosta ai lettori di
	schermo, come quando è chiusa del tutto: i suoi comandi non rispondono più.

	La miniatura (com'era il lavoro in quel punto, in piccolo) e «Guarda com'era» (#387, PIANO §4.1) ci sono solo nell'app
	vera, con la cartella di un progetto, e solo per un punto di cui c'è il punto di ripristino: altrove la scheda non
	promette ciò che non c'è (D19). Sul punto che il risultato sta già mostrando la scheda resta corta (l'ora, la richiesta
	e i comandi): la miniatura ripeteva in piccolo la pagina grande (P7).
-->
<script lang="ts">
	import Icona from '../../aspetto/Icona.svelte';
	import type { PuntoLinea } from '../../chat/linea';
	import { figurinaDelPunto } from '../../file/comEra.svelte';
	import Figurina from './Figurina.svelte';
	import type { ConfermaRitorno } from '../../chat/turno.svelte';
	import * as ripristino from '../../file/ripristino.svelte';
	import { nomeDi } from '../../file/apri';
	import { m } from '../../paraglide/messages.js';
	import { SEGNO, dividi } from '../Frase.svelte';

	let {
		punto,
		aperta,
		ora,
		titolo,
		nomeAi,
		lavora,
		conferma,
		pos,
		scarto,
		cartella,
		conComEra = false,
		guardato = false,
		guardaAltro = false,
		preferiti = [],
		elemento = $bindable(),
		onGuarda,
		onTorna,
		onConferma,
		onLasciaStare,
		onChiudi,
		onDentro,
		onFuori
	}: {
		punto: PuntoLinea | undefined;
		aperta: boolean;
		/** L'ora del punto, «18:36»; con il giorno se non è oggi («ieri 18:36»). */
		ora: string;
		titolo: string;
		nomeAi: string;
		/** L'AI sta lavorando: non si torna (prima la si ferma, o si aspetta). */
		lavora: boolean;
		/** La conferma del ritorno a questo punto, se la persona l'ha chiesta. */
		conferma: ConfermaRitorno | null;
		/** Il centro del punto, in px dal bordo sinistro della pista. */
		pos: number;
		/** Lo spostamento che tiene la scheda dentro la pista. */
		scarto: number;
		/** La cartella del progetto, per la miniatura. */
		cartella?: string | undefined;
		/** «Guarda com'era» c'è (l'app vera, con una cartella). */
		conComEra?: boolean;
		/** Questo è il punto che il risultato sta mostrando. */
		guardato?: boolean;
		/** Si guarda un altro punto: prima si guarda questo, poi si torna. */
		guardaAltro?: boolean;
		/** I file che la richiesta di prima ha toccato, per scegliere che cosa disegnare nella miniatura. */
		preferiti?: string[];
		elemento?: HTMLElement | undefined;
		onGuarda?: () => void;
		onTorna: () => void;
		onConferma: () => void;
		onLasciaStare: () => void;
		onChiudi: () => void;
		onDentro: () => void;
		onFuori: () => void;
	} = $props();

	/** Che cosa ha fatto da qui la risposta, nelle parole del disegno. */
	const cosa = $derived.by(() => {
		const p = punto;
		if (!p) return '';
		switch (p.esito) {
			case 'in-corso':
				return m.linea_scheda_lavora({ nome: nomeAi });
			case 'aspetta':
				return m.linea_scheda_aspetta({ nome: nomeAi });
			case 'fermato':
				return m.linea_scheda_fermato({ nome: nomeAi });
			case 'errore':
				return m.linea_scheda_errore({ nome: nomeAi });
			case 'accesso-perso':
				return m.linea_scheda_accesso_perso({ nome: nomeAi });
			case 'senza-risposta':
				return m.linea_scheda_senza_risposta();
			default:
				return p.file.length || p.cambiati
					? Math.max(p.file.length, p.cambiati) === 1
						? m.linea_scheda_cambiato_uno({ nome: nomeAi, n: Math.max(p.file.length, p.cambiati) })
						: m.linea_scheda_cambiato_molti({
								nome: nomeAi,
								n: Math.max(p.file.length, p.cambiati)
							})
					: m.linea_scheda_risposto({ nome: nomeAi });
		}
	});
	const nomi = $derived((punto?.file ?? []).map(nomeDi).filter((n, i, a) => a.indexOf(n) === i));
	/** Quanti file la scheda dice di aver cambiato, e quanti ne nomina: «6 file» con tre nomi dice «e altri 3» (P5). */
	const quantiCambiati = $derived(Math.max(punto?.file.length ?? 0, punto?.cambiati ?? 0));
	const MOSTRATI = 6;
	const altri = $derived(Math.max(0, quantiCambiati - Math.min(nomi.length, MOSTRATI)));
	const piano = $derived(conferma?.piano ?? null);
	const quanti = $derived(piano ? ripristino.quanti(piano) : 0);
	const righe = $derived(piano ? ripristino.pianoInParole(piano) : []);
	const oraSola = $derived(ora.replace(/^\S+ (?=\d)/, ''));
	const ritorno = $derived(dividi(m.linea_scheda_tornano({ ora: SEGNO })));
	/** Si può guardare com'era: c'è il punto di ripristino di prima di questa richiesta. */
	const siGuarda = $derived(conComEra && !!punto?.punto);
	/** Sul punto che il risultato mostra già la scheda resta corta. */
	const corta = $derived(siGuarda && guardato);
</script>

<div
	class="scheda"
	id="scheda"
	role="dialog"
	tabindex="-1"
	aria-modal="false"
	aria-labelledby="scheda-titolo"
	data-aperta={aperta || undefined}
	data-corta={corta || undefined}
	inert={!aperta}
	aria-hidden={aperta ? undefined : 'true'}
	style:--pos="{pos}px"
	style:--scarto="{scarto}px"
	bind:this={elemento}
	onmouseenter={onDentro}
	onmouseleave={onFuori}
>
	{#if punto}
		<p class="scheda__ora"><b>{ora}</b><span>{m.linea_scheda_prima()}</span></p>
		<p class="scheda__titolo" id="scheda-titolo">{titolo}</p>
		{#if siGuarda && cartella && !corta}
			<div class="scheda__miniatura" aria-hidden="true">
				<Figurina
					carica={() => figurinaDelPunto(cartella, punto!.punto!, preferiti)}
					chiave="{punto?.punto}|{cartella}"
				/>
			</div>
		{/if}
		<div class="scheda__file">
			<p>{cosa}</p>
			{#if nomi.length && punto.esito !== 'in-corso'}
				<ul>
					{#each nomi.slice(0, MOSTRATI) as n (n)}<li><code>{n}</code></li>{/each}
					{#if altri}<li>{m.linea_scheda_e_altri({ n: altri })}</li>{/if}
				</ul>
			{/if}
			<!-- la cartella era troppo grande (D15): il motivo vero, in una frase sua dopo l'elenco dei file (percorso, `senzaPunto`) -->
			{#if punto.senzaPunto}
				<p>
					{punto.perche
						? m.linea_scheda_senza_punto_grande({ perche: punto.perche, nome: nomeAi })
						: m.linea_scheda_senza_punto()}
				</p>
			{/if}
		</div>
		{#if conferma}
			<div class="scheda__conferma" role="status">
				{#if conferma.errore}
					<p>{conferma.errore}</p>
				{:else if !piano}
					<p>{m.linea_scheda_controllo()}</p>
				{:else if quanti === 0}
					<p>{m.linea_scheda_gia_come_prima()}</p>
				{:else}
					<p>
						{ritorno[0]}<b>{oraSola}</b>{ritorno[1]}
					</p>
					{#if conferma.dopo > 0}
						<p>
							{conferma.dopo === 1
								? m.linea_scheda_dopo_una()
								: m.linea_scheda_dopo_molte({ n: conferma.dopo })}
						</p>
					{/if}
					{#if righe.length}
						<ul class="scheda__piano">
							{#each righe as r (r.frase)}
								<li>
									{r.frase}:
									{#each r.nomi as n, k (n)}<code>{n}</code>{k < r.nomi.length - 1
											? ', '
											: ''}{/each}{#if r.altri}&nbsp;{m.linea_scheda_e_altri({ n: r.altri })}{/if}.
								</li>
							{/each}
						</ul>
					{/if}
					<small class="scheda__fuori">{m.linea_scheda_fuori({ nome: nomeAi })}</small>
				{/if}
			</div>
		{/if}
		<div class="scheda__comandi">
			{#if conferma}
				<!-- l'ordine del percorso: «Sì, torna alle …» per primo, «Lascia stare» dopo (e così anche Tab) -->
				{#if !conferma.errore && (!piano || quanti > 0)}
					<button
						type="button"
						class="comando comando--ritorno"
						data-torna
						aria-disabled={!piano || undefined}
						onclick={() => {
							// mentre conta i file il comando ha già il fuoco, ma non fa niente
							if (piano) onConferma();
						}}><Icona nome="indietro" />{m.linea_scheda_si_torna({ ora: oraSola })}</button
					>
				{/if}
				<button type="button" class="comando comando--discreto" onclick={onLasciaStare}
					>{conferma.errore || (piano && quanti === 0)
						? m.linea_scheda_chiudi()
						: m.linea_scheda_lascia_stare()}</button
				>
			{:else}
				{#if siGuarda}
					<button type="button" class="comando" data-guarda onclick={onGuarda}
						><Icona nome="occhio" />{guardato
							? m.linea_scheda_torna_adesso()
							: m.linea_scheda_guarda_comera()}</button
					>
				{/if}
				{#if punto.tornaQui && !guardaAltro}
					<button
						type="button"
						class="comando comando--ritorno"
						data-torna
						disabled={lavora}
						title={lavora ? m.linea_scheda_prima_ferma({ nome: nomeAi }) : undefined}
						onclick={onTorna}><Icona nome="indietro" />{m.linea_scheda_torna_qui()}</button
					>
				{/if}
			{/if}
			<button type="button" class="comando comando--discreto solo-telefono" onclick={onChiudi}
				>{m.linea_scheda_chiudi()}</button
			>
		</div>
	{/if}
</div>

<style>
	/* Che cosa farebbe il ritorno, per tipo di cambiamento («1 file torna come prima: index.html.»): sta nella conferma e si
	   legge anche quando la scheda è corta (guardando com'era), a differenza di «che cosa ha fatto» (`.scheda__file`). Stessa
	   misura e stesso colore dell'elenco del disegno, solo con i token. */
	.scheda__piano {
		display: grid;
		gap: var(--s-1);
		margin-block-start: var(--s-1);
		font-size: var(--testo-piccolo);
		color: var(--c-testo-3);
	}
	.scheda__piano :global(code) {
		color: var(--c-testo-2);
	}
</style>
