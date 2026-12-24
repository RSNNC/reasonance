<!--
	Il messaggio che la persona ha scritto mentre l'AI lavora, finché l'AI non l'ha preso (design system, componenti/mentre.css, #396, `percorso-v1.8.47`). Sta
	nella chat, dove la persona l'ha scritto: con Claude Code dentro il turno in corso, sotto il passo (`.attesa`); con le CLI di un messaggio per volta in un
	turno suo, dopo quello in corso (`.attesa--fila`: sarà una richiesta nuova). La domanda è un passo più grigia (il colore delle risposte); sotto, lo stato
	(«○ in attesa · Claude lo legge appena finisce il passo in corso», l'ora a destra) e i comandi: «Ritira» e «Ferma e manda ora».

	Con più messaggi in attesa i comandi hanno un nome che dice di quale messaggio sono («Ritira «Già che ci sei, metti…»»), e si vedono sull'ultimo mandato e,
	sugli altri, sotto il puntatore o col fuoco (`mentre.css`). Con uno solo il nome è la parola che si vede.
-->
<script lang="ts">
	import Icona from '../../aspetto/Icona.svelte';
	import { dissolviViaIn, esceInAltezzaIn, saleIn } from '../../aspetto/transizioni';
	import type { MessaggioInAttesa } from '../../chat/turno.svelte';
	import { ora as oraDi, quandoPreciso } from '../../chat/ore';
	import Immagine from '../Immagine.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		messaggio,
		modo = 'after-turn',
		fila = false,
		nomeAi,
		ultima = false,
		tutti = 1,
		inUscita = 'ritirato',
		onRitira,
		onMandaOra
	}: {
		messaggio: MessaggioInAttesa;
		/** Che cosa farà la CLI di questo messaggio: Claude Code lo legge a fine passo, le altre lo fanno partire quando hanno finito. */
		modo?: 'next-step' | 'immediate' | 'after-turn';
		/** Una CLI di un messaggio per volta: il messaggio sta in un turno suo, dopo quello in corso. */
		fila?: boolean;
		nomeAi: string;
		/** È l'ultimo mandato: i suoi comandi si vedono sempre (sugli altri, sotto il puntatore o col fuoco). */
		ultima?: boolean;
		/** Quanti messaggi aspettano: da due in su i comandi dicono di quale messaggio sono. */
		tutti?: number;
		/** Perché se ne va: l'AI lo ha letto (si chiude in fretta, e un altro sale sopra il passo) o la persona lo ha ritirato. */
		inUscita?: 'preso' | 'ritirato';
		onRitira: (id: string) => void;
		onMandaOra: (id: string) => void;
	} = $props();

	/** Le prime cinque parole, con i puntini se ce ne sono altre: il nome dei comandi dice di quale messaggio sono. */
	const inizio = $derived.by(() => {
		const parole = messaggio.testo.trim().split(/\s+/).filter(Boolean);
		return parole.slice(0, 5).join(' ') + (parole.length > 5 ? '…' : '');
	});
	const parte = $derived(messaggio.stato !== 'attesa');
	const quando = $derived(
		modo === 'next-step'
			? m.chat_attesa_fine_passo({ nome: nomeAi })
			: m.chat_attesa_fine_lavoro({ nome: nomeAi })
	);
	const parti = $derived(messaggio.parti?.nomi ?? []);

	// l'ora e il disegno: come la riga dell'esito, il segno è un anello fermo (un messaggio che aspetta non lavora)
	const ora = $derived(oraDi(messaggio.at));
	// «Ferma e manda ora»: il messaggio sfuma sul posto insieme al passo del turno fermato; gli altri si chiudono
	// La presa: nello stesso istante in cui se ne va (non si vede più: `visibility`), il messaggio che c'era già nascosto prende il suo posto sopra il passo (`MessaggioPreso`);
	// il suo posto si chiude in `--t-breve` mentre l'altro sale, e la chat non si accorcia di colpo (il disegno chiude la riga di stato mentre il messaggio sale)
	const uscita = (nodo: Element) =>
		messaggio.stato === 'presa-via'
			? esceInAltezzaIn(nodo, { tempo: '--t-breve' })
			: messaggio.stato === 'parte'
				? dissolviViaIn(nodo, { tempo: '--t-rapido' })
				: esceInAltezzaIn(nodo, { tempo: inUscita === 'preso' ? '--t-rapido' : '--t-breve' });
</script>

<svelte:element
	this={fila ? 'li' : 'div'}
	class={['attesa', fila && 'turno attesa--fila']}
	data-ultima={ultima || undefined}
	data-attesa={messaggio.id}
	data-presa={messaggio.stato === 'presa'
		? 'riga'
		: messaggio.stato === 'presa-via'
			? 'via'
			: undefined}
	hidden={messaggio.nascosto || undefined}
	in:saleIn={{ tempo: '--t-medio' }}
	out:uscita
	onoutrostart={(e: Event) => {
		// se il fuoco era su un suo comando («Ritira», «Ferma e manda ora»), il messaggio se ne va e il fuoco non cade sulla pagina: torna nel campo (giudizio 1)
		if ((e.currentTarget as HTMLElement).contains(document.activeElement))
			document.querySelector<HTMLTextAreaElement>('#domanda')?.focus({ preventScroll: true });
	}}
>
	<p class="turno__domanda">
		{#each parti as parte (parte)}<span class="parte"
				><Icona nome="indica" />{parte.charAt(0).toUpperCase() + parte.slice(1)}</span
			>{/each}{messaggio.testo}
	</p>
	{#if messaggio.immagini.length || messaggio.documenti.length}
		<ul class="attesa__allegati" aria-label={m.conversazione_turno_allegati()}>
			{#each messaggio.immagini as img, k (k)}
				<li class="allegato">
					<Immagine immagine={img} alt={m.conversazione_turno_immagine_allegata({ n: k + 1 })} />
				</li>
			{/each}
			{#each messaggio.documenti as d, k (k)}
				<li class="allegato" title={d.name}>
					<Icona nome="file" /><span class="allegato__nome">{d.name}</span>
				</li>
			{/each}
		</ul>
	{/if}
	<div class="attesa__sotto">
		<p class="attesa__stato">
			<span class="attesa__segno">{m.chat_attesa_stato()}</span>
			<span class="attesa__quando">{quando}</span><time
				class="ora"
				datetime={new Date(messaggio.at).toISOString()}
				title={quandoPreciso(messaggio.at)}>{ora}</time
			>
		</p>
		<div class="attesa__comandi">
			<button
				type="button"
				class="comando comando--discreto"
				disabled={parte}
				aria-label={tutti > 1 ? m.chat_attesa_ritira_con_inizio({ inizio }) : undefined}
				onclick={() => onRitira(messaggio.id)}>{m.chat_attesa_ritira()}</button
			><button
				type="button"
				class="comando comando--discreto"
				disabled={parte}
				aria-label={tutti > 1 ? m.chat_attesa_ferma_e_manda_ora_con_inizio({ inizio }) : undefined}
				onclick={() => onMandaOra(messaggio.id)}>{m.chat_attesa_ferma_e_manda_ora()}</button
			>
		</div>
	</div>
</svelte:element>

<style>
	/* La presa (#396, `percorso-v1.8.47`): la riga di stato sfuma in `--t-rapido` mentre il passo sfuma; il testo del messaggio resta, e sale al suo posto subito dopo */
	.attesa[data-presa] > :global(.attesa__sotto) {
		opacity: 0;
		pointer-events: none;
		transition: opacity var(--t-rapido) var(--curva-sfuma-via);
	}
	/* il messaggio è salito: questo posto non si vede più, e si chiude in `--t-breve` */
	.attesa[data-presa='via'] {
		visibility: hidden;
	}
</style>
