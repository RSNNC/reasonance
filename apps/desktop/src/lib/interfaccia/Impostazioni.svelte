<!--
	Le Impostazioni (design system, componenti/impostazioni.css e primo.css, `.impostazioni`; `percorso-v1.3`, #imp-…):
	una finestra sopra il lavoro (al telefono a tutto schermo), con le cinque sezioni a sinistra (al telefono in fila in
	alto) e a destra le righe: il nome, sotto in grigio che cosa fa, a destra il comando. Ogni scelta vale subito e resta.
	Si apre dalla barra della finestra e con Ctrl + , ; Esc chiude e il fuoco torna a chi l'ha aperta. Le sezioni si
	cambiano con un clic o con le frecce; il pannello di prima sfuma via (`--t-rapido`), poi entra il nuovo (`--t-medio`).
	Altezza fissa, così cambiando sezione la finestra non salta.
-->
<script lang="ts">
	import { tick, untrack, type Component } from 'svelte';
	import Icona from '../aspetto/Icona.svelte';
	import { curva, durata } from '../aspetto/movimento';
	import {
		ciSonoFinestreSotto,
		entraFinestra,
		finestraAperta,
		finestraChiusa,
		veloEntra
	} from '../aspetto/entrata';
	import { sfumaVia, type Uscita } from '../aspetto/uscita';
	import { ui, type SezioneImpostazioni } from '../lavoro/stato.svelte';
	import Vuota from './impostazioni/Vuota.svelte';
	import { m } from '../paraglide/messages.js';

	// le sezioni, una per file in impostazioni/
	const MODULI = import.meta.glob<{ default: Component }>('./impostazioni/Imp*.svelte', {
		eager: true
	});
	const corpo = (nome: string): Component =>
		MODULI[`./impostazioni/${nome}.svelte`]?.default ?? Vuota;

	const SEZIONI: {
		valore: SezioneImpostazioni;
		nome: () => string;
		frase: () => string;
		corpo: Component;
	}[] = [
		{
			valore: 'ai',
			nome: m.impostazioni_sezione_ai,
			frase: m.impostazioni_frase_ai,
			corpo: corpo('ImpAi')
		},
		{
			valore: 'progetti',
			nome: m.impostazioni_sezione_progetti,
			frase: m.impostazioni_frase_progetti,
			corpo: corpo('ImpProgetti')
		},
		{
			valore: 'aspetto',
			nome: m.impostazioni_sezione_aspetto,
			frase: m.impostazioni_frase_aspetto,
			corpo: corpo('ImpAspetto')
		},
		{
			valore: 'voce',
			nome: m.impostazioni_sezione_voce,
			frase: m.impostazioni_frase_voce,
			corpo: corpo('ImpVoce')
		},
		{
			valore: 'aggiornamenti',
			nome: m.impostazioni_sezione_aggiornamenti,
			frase: m.impostazioni_frase_aggiornamenti,
			corpo: corpo('ImpAggiornamenti')
		},
		{
			valore: 'registro',
			nome: m.impostazioni_sezione_registro,
			frase: m.impostazioni_frase_registro,
			corpo: corpo('ImpRegistro')
		}
	];

	let finestra = $state<HTMLDialogElement>();
	let sezioni = $state<HTMLElement>();
	/** L'ultimo gesto con cui la persona ha fatto qualcosa: decide dove va il fuoco quando le Impostazioni si aprono. */
	let ultimoGesto: 'tastiera' | 'puntatore' = 'puntatore';
	$effect(() => {
		const tastiera = (e: KeyboardEvent) => {
			if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) ultimoGesto = 'tastiera';
		};
		const puntatore = () => (ultimoGesto = 'puntatore');
		window.addEventListener('keydown', tastiera, true);
		window.addEventListener('pointerdown', puntatore, true);
		return () => {
			window.removeEventListener('keydown', tastiera, true);
			window.removeEventListener('pointerdown', puntatore, true);
		};
	});

	/** La pagina di una chiave (`#imp-chiave`): sta dentro «La tua AI», che resta la sezione segnata a sinistra. */
	const CHIAVE = {
		valore: 'chiave' as const,
		nome: m.impostazioni_sezione_chiave,
		frase: () => '',
		corpo: corpo('ImpChiave')
	};
	const pannello = $derived(
		ui.impostazioni.sezione === 'chiave'
			? CHIAVE
			: (SEZIONI.find((s) => s.valore === ui.impostazioni.sezione) ?? SEZIONI[0]!)
	);
	const sezione = $derived(pannello.valore === 'chiave' ? SEZIONI[0]! : pannello);

	/**
	 * Chiudendosi sfumano, come nel percorso (`esce(imp)`; passo 6b, difetto 10): la finestra si chiude subito, com'era, e
	 * sfuma la sua immagine (aspetto/uscita.ts). Va chiesta prima che il disegno cambi: per questo `$effect.pre`. Sopra
	 * Collega il velo resta (è il suo), e riaperte a metà l'immagine se ne va.
	 */
	let uscita: Uscita | null = null;
	$effect.pre(() => {
		const d = finestra;
		const aperta = ui.impostazioni.aperta;
		if (!d) return;
		untrack(() => {
			if (aperta) {
				uscita?.annulla();
				uscita = null;
			} else if (d.open && !uscita)
				uscita = sfumaVia(d, { velo: !ciSonoFinestreSotto(d), alFine: () => (uscita = null) });
		});
	});

	/** Chi aveva il fuoco quando si sono aperte: ci torna quando si chiudono. */
	let daChi: HTMLElement | null = null;
	/** L'ultima apertura «sopra» un'altra finestra (Collega) già fatta. */
	let sopraFatto: number | undefined;
	$effect(() => {
		const d = finestra;
		if (!d) return;
		const sopra = ui.impostazioni.sopra;
		// «Vedi i dettagli» da Collega con le Impostazioni già aperte sotto di lei: si riaprono, così stanno in cima
		if (ui.impostazioni.aperta && d.open && sopra !== undefined && sopra !== sopraFatto) {
			sopraFatto = sopra;
			daChi = document.activeElement as HTMLElement | null;
			d.close();
			finestraChiusa(d);
			d.showModal();
			finestraAperta(d);
			return;
		}
		if (ui.impostazioni.aperta && !d.open) {
			sopraFatto = sopra;
			const daRegistro = untrack(() => ui.registroVerso) !== null;
			daChi = document.activeElement as HTMLElement | null;
			d.showModal();
			// entrano come nel percorso (`entra(imp)` e il velo; passo 7); sopra Collega senza un secondo velo
			veloEntra(d);
			finestraAperta(d);
			entraFinestra(d);
			// riaperte, cominciano dall'alto (lo scorrimento di prima, per esempio verso una riga del registro, non resta)
			const c = d.querySelector<HTMLElement>('.impostazioni__corpo');
			if (c && !daRegistro) c.scrollTop = 0;
			// aperte con la tastiera il fuoco va sulla sezione scelta (le frecce cambiano sezione subito); col mouse o col
			// dito va al titolo: sulla sezione WebKitGTK disegnava l'anello anche al clic
			void tick().then(() => {
				// «Vedi i dettagli»: il fuoco lo mette il registro, sulla riga aperta
				if (daRegistro) return;
				const voce = sezioni?.querySelector<HTMLElement>('[aria-current="true"]');
				voce?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
				if (ultimoGesto === 'tastiera' && !ui.stretta) voce?.focus();
				else d.querySelector<HTMLElement>('.impostazioni__titolo')?.focus();
			});
		} else if (!ui.impostazioni.aperta && d.open) {
			d.close();
			finestraChiusa(d);
			// chi aveva il fuoco può non esserci più, o non vedersi (la chat è con un account che si è rimosso da qui: il
			// campo è sparito): il fuoco va su «Apri una chat nuova» invece di cadere sul corpo della pagina (P19, giudizio 8)
			const torna =
				daChi?.isConnected && daChi.getClientRects().length > 0
					? daChi
					: document.querySelector<HTMLElement>('[data-senza-account-nuova]');
			torna?.focus({ preventScroll: true });
			daChi = null;
		}
	});

	function chiudi() {
		const dietro = ui.impostazioni.dietro;
		// il registro era salito sopra Collega con le Impostazioni già aperte sotto: non si chiudono, si torna dov'erano (#392)
		if (dietro && ui.collega !== null && finestra?.open) return void tornaSotto(dietro);
		ui.impostazioni = { ...ui.impostazioni, aperta: false, sopra: undefined, dietro: undefined };
	}
	/** Lo scorrimento che ogni sezione aveva l'ultima volta che si è scorsa: chi torna sotto Collega lo ritrova. */
	const scorrimenti: Partial<Record<SezioneImpostazioni, number>> = {};
	/** Il cambio di sezione del ritorno non ha entrata né uscita: lo copre l'immagine del registro che sfuma via. */
	let cambioSubito = false;
	/** L'immagine del registro che sfuma via sopra a tutto, mentre dietro di lei la finestra vera è già tornata sotto Collega. */
	let uscitaDietro: Uscita | null = null;
	/**
	 * Chiuso il registro che era salito sopra Collega: la finestra non si chiude. L'immagine del registro, com'è, sfuma via
	 * (`--t-uscita`, come ogni uscita) sopra a tutto; dietro di lei la finestra vera torna alla sezione di prima, scende sotto
	 * Collega (si richiude e si riapre, poi Collega risale) e il fuoco torna a «Vedi i dettagli». Il velo resta uno solo
	 * (`finestraAperta`). `percorso-v1.8.17`, `tornaSotto` di `primo.js`.
	 */
	function tornaSotto(dietro: NonNullable<typeof ui.impostazioni.dietro>) {
		const d = finestra;
		if (!d) return;
		uscitaDietro?.annulla();
		uscitaDietro = sfumaVia(d, { velo: false, alFine: () => (uscitaDietro = null) });
		cambioSubito = true;
		sopraFatto = undefined; // la prossima volta che il registro sale sopra Collega la finestra si rialza di nuovo
		ui.impostazioni = {
			aperta: true,
			sezione: dietro.sezione,
			diretta: true,
			chiave: dietro.chiave
		};
		void tick().then(async () => {
			d.close();
			finestraChiusa(d);
			d.showModal();
			finestraAperta(d);
			const c = d.querySelector<HTMLElement>('.impostazioni__corpo');
			if (c) c.scrollTop = scorrimenti[dietro.sezione] ?? 0;
			// Collega risale sopra di lei (la finestra che si apre dopo sta sopra), senza entrare di nuovo
			ui.collegaRialza++;
			await tick();
			// la finestra e Collega si sono riaperte dopo la sua immagine: l'immagine del registro, che sfuma, torna sopra a tutte
			uscitaDietro?.inCima();
			if (daChi?.isConnected) daChi.focus({ preventScroll: true });
			cambioSubito = false;
		});
	}
	function scegli(s: SezioneImpostazioni) {
		// sopra Collega (il registro) si cambia sezione e la finestra resta dov'è, con ciò che c'è da ricordare
		ui.impostazioni = {
			aperta: true,
			sezione: s,
			sopra: ui.impostazioni.sopra,
			dietro: ui.impostazioni.dietro
		};
		finestra?.querySelector<HTMLElement>('.impostazioni__corpo')?.scrollTo({ top: 0 });
		void tick().then(() =>
			sezioni
				?.querySelector<HTMLElement>('[aria-current="true"]')
				?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
		);
	}
	/** Le frecce fra le sezioni (in colonna e in fila), Home e Fine: la sezione cambia subito. */
	function tasti(e: KeyboardEvent) {
		const tutte = [...(sezioni?.querySelectorAll<HTMLElement>('[data-sezione]') ?? [])];
		const i = tutte.indexOf(document.activeElement as HTMLElement);
		if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
		const k = {
			ArrowDown: i + 1,
			ArrowRight: i + 1,
			ArrowUp: i - 1,
			ArrowLeft: i - 1,
			Home: 0,
			End: tutte.length - 1
		}[e.key];
		if (k === undefined) return;
		e.preventDefault();
		const t = tutte[(k + tutte.length) % tutte.length]!;
		scegli(t.dataset.sezione as SezioneImpostazioni);
		t.focus();
	}

	// il pannello di prima sfuma via, poi entra il nuovo (misurato nel percorso: senza l'uscita il cambio «saltava»)
	const via = (_nodo: Element) => ({
		duration: cambioSubito ? 0 : durata('--t-rapido'),
		easing: curva('--curva-sfuma-via'),
		css: (t: number) => `opacity: ${t}`
	});
	const dentro = (_nodo: Element) => ({
		delay: cambioSubito ? 0 : durata('--t-rapido'),
		duration: cambioSubito ? 0 : durata('--t-medio'),
		easing: curva('--curva-dissolvenza'),
		css: (t: number) => `opacity: ${t}`
	});
</script>

<dialog
	bind:this={finestra}
	class="impostazioni"
	data-sopra={ui.impostazioni.sopra !== undefined ? '' : undefined}
	aria-labelledby="titolo-impostazioni"
	oncancel={(e) => {
		e.preventDefault();
		chiudi();
	}}
	onclick={(e) => {
		if (e.target === finestra) chiudi();
	}}
>
	<div class="impostazioni__testa">
		<h2 class="impostazioni__titolo" id="titolo-impostazioni" tabindex="-1">
			{m.impostazioni_titolo()}
		</h2>
		<button
			type="button"
			class="comando comando--discreto comando--icona"
			aria-label={m.impostazioni_chiudi()}
			title={m.impostazioni_chiudi()}
			onclick={chiudi}><Icona nome="chiudi" /></button
		>
	</div>
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<nav
		class="impostazioni__sezioni"
		aria-label={m.impostazioni_sezioni()}
		bind:this={sezioni}
		onkeydown={tasti}
	>
		{#each SEZIONI as s (s.valore)}
			<button
				type="button"
				data-sezione={s.valore}
				aria-current={s.valore === sezione.valore ? 'true' : undefined}
				onclick={() => scegli(s.valore)}>{s.nome()}</button
			>
		{/each}
	</nav>
	<div
		class="impostazioni__corpo"
		onscroll={(e) => (scorrimenti[ui.impostazioni.sezione] = e.currentTarget.scrollTop)}
	>
		{#if ui.impostazioni.aperta}
			{#key pannello.valore}
				{#if pannello.valore === 'chiave'}
					<!-- la pagina della chiave ha il suo titolo («Aggiungi una chiave», «La chiave di …») -->
					<section class="imp-pannello" aria-labelledby="chiave-titolo" in:dentro out:via>
						<pannello.corpo />
					</section>
				{:else}
					<section class="imp-pannello" aria-label={pannello.nome()} in:dentro out:via>
						<p class="impostazioni__frase">{pannello.frase()}</p>
						<pannello.corpo />
					</section>
				{/if}
			{/key}
		{/if}
	</div>
</dialog>

<style>
	/* il bordo che il browser dà al <dialog> si toglie con una regola che pesa zero (:where): così il bordo del disegno nei
	   colori forzati (primo.css) vale ancora (porting, passo 5: le finestre restavano senza bordo) */
	:where(.impostazioni) {
		border: 0;
	}
	/* il <dialog> si apre con showModal(): qui si toglie solo il margine che il browser gli dà, perché la regola del disegno
	   (a metà, con lo spostamento) valga uguale. I lati restano quelli del disegno: al telefono `inset: 0` la stende su
	   tutto lo schermo (con «bottom: auto» qui era più alta dello schermo e il fondo di ogni sezione non si raggiungeva) */
	.impostazioni {
		margin: 0;
		padding: 0;
		max-width: none;
		max-height: none;
		color: inherit;
	}
	.impostazioni:not([open]) {
		display: none;
	}
	.impostazioni::backdrop {
		background: var(--c-velo-fondo);
	}
	/* sopra Collega (il registro da un suo errore) il velo è uno solo (aspetto/entrata.ts) */
	.impostazioni:global([data-senza-velo])::backdrop {
		background: transparent;
	}
	.impostazioni__titolo:focus {
		outline: 0;
	}
	/* fra l'uscita del pannello di prima e l'entrata del nuovo stanno insieme per un attimo: uno sopra l'altro */
	.impostazioni__corpo > :global(.imp-pannello) {
		grid-area: 1 / 1;
	}
</style>
