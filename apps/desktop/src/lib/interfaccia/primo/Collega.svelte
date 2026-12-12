<!--
	«Collega» (#200; design system, componenti/primo.css, .collega, .passo-c, .modi; `percorso-v1.5.1`, #collega…): collegare una
	CLI dall'app, senza scrivere comandi. Una finestra stretta sopra ciò che c'era (il benvenuto, le Impostazioni, la
	chat), una cosa alla volta: i passi della ricetta sono punti su un asse verticale, come i punti della linea del lavoro.
	Il passo di adesso ha l'anello dell'accento (respira mentre si aspetta), quelli fatti sono pieni, quelli dopo un
	filetto; «Collegata» si posa nel verde dell'esito. Un errore è detto sul suo passo con una frase breve, il recupero lì
	accanto e «Vedi i dettagli» (il registro sopra Collega, D23). Il codice incollato parte da solo.

	D24: quattro passi uguali per ogni CLI, «Come accedi» (l'elenco dei modi, o il solo modo già scelto), «Accedi» (dentro
	cambia col modo: la pagina e il codice, la chiave, il terminale), «Controllo l'accesso», «Collegata».

	I passi li dichiara la ricetta della CLI (`login.methods`): la macchina sta in `transport/collega.svelte.ts`, qui resta
	ciò che si vede. In fondo, a collegamento fatto, «Fatto», «Usa Claude» (dal primo avvio) o «Riprova la stessa domanda»
	(dalla scheda d'errore): lo dice chi apre la finestra (`ui.collegaPoi`).
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { slide } from 'svelte/transition';
	import Icona from '../../aspetto/Icona.svelte';
	import { curva, durata } from '../../aspetto/movimento';
	import { gruppo } from '../../aspetto/tastiera';
	import {
		ciSonoFinestreSotto,
		entraFinestra,
		finestraAperta,
		finestraChiusa,
		veloEntra
	} from '../../aspetto/entrata';
	import { sfumaVia, type Uscita } from '../../aspetto/uscita';
	import { annuncia } from '../../annunci.svelte';
	import type { CliId } from '../../transport/cli';
	import { profili } from '../../transport/profili.svelte';
	import { motoreTauri, type MotoreLogin } from '../../transport/login';
	import {
		Collegamento,
		NOMI_PASSI,
		NOTA_MODO,
		type Doppione,
		type PassoCollega
	} from '../../transport/collega.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import type { CollegaPoi } from '../../lavoro/stato.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		cli = $bindable(null),
		account = null,
		nuovo = false,
		motore = motoreTauri,
		poi = null,
		oncollegata,
		ondoppione,
		inuso,
		onaccetta
	}: {
		/** La CLI da collegare; `null` = finestra chiusa. */
		cli?: CliId | null;
		/** L'account aggiunto che si collega (#373, F20): il percorso è lo stesso (D24), cambiano il titolo, una frase nel
		 *  passo «Accedi» e le parole di «Collegata». `null` = l'accesso di sempre. */
		account?: string | null;
		/**
		 * L'account l'ha appena creato «Aggiungi un account» (P19, F20): le parole sono quelle di un account nuovo. Se c'è già
		 * (un accesso perso, una riga «Collega»), si ricollega con parole che lo nominano. Se Collega si chiude senza finire
		 * l'account nuovo non resta in elenco.
		 */
		nuovo?: boolean;
		motore?: MotoreLogin;
		/** Il comando in fondo a collegamento fatto (senza: «Fatto»). */
		poi?: CollegaPoi | null;
		/** L'accesso c'è: chi apre la finestra aggiorna le sonde (di un account, anche chi è e i suoi modelli). */
		oncollegata?: (cli: CliId, account: string | null) => void | Promise<void>;
		/** L'indirizzo dell'account appena collegato non torna (F22, P20, P21): chi apre la finestra lo sa e lo dice qui. Vale anche per quello di sempre. */
		ondoppione?: (cli: CliId, account: string | null) => Doppione | null | Promise<Doppione | null>;
		/** L'account si usa, dopo aver controllato (P21)? Se no Collega non dice «collegato». */
		inuso?: (cli: CliId, account: string | null) => boolean;
		/** «Usa nuovo@altro.it» (F22, P20): la persona ha confermato l'indirizzo diverso da quello di prima. `false` se non si può (P21). */
		onaccetta?: (cli: CliId, account: string | null) => boolean | void | Promise<boolean | void>;
	} = $props();

	const id = $props.id();
	let finestra = $state<HTMLDialogElement>();
	let campoCodice = $state<HTMLInputElement>();
	let campoChiave = $state<HTMLInputElement>();
	/** «Mostra la chiave»: la chiave si legge per controllarla prima di salvarla (c'era già, resta). */
	let chiaveInChiaro = $state(false);
	const col = new Collegamento(
		{
			get motore() {
				return motore;
			},
			get oncollegata() {
				return oncollegata;
			},
			get ondoppione() {
				return ondoppione;
			},
			get inuso() {
				return inuso;
			},
			get onaccetta() {
				return onaccetta;
			}
		},
		{
			fuocoCodice: () => campoCodice?.focus({ preventScroll: true }),
			fuocoChiave: () => campoChiave?.focus({ preventScroll: true })
		}
	);

	/**
	 * Com'era l'account quando Collega si è aperta (P19): le parole non cambiano a metà strada, anche se alla fine il nome
	 * di un account senza nome scelto diventa il suo indirizzo.
	 */
	let comeEra = $state<{ nome: string; email: string | null } | null>(null);

	// la finestra segue `cli` (e l'account) e basta: aperta con una CLI, chiusa con null
	$effect(() => {
		const c = cli;
		const a = account;
		untrack(() => {
			// dove gli account si distinguono (più di uno) anche quello di sempre ha parole che lo nominano (P21)
			const prima = c && (a || profili.piuDiUno(c)) ? profili.conto(c, a) : undefined;
			comeEra = prima ? { nome: prima.nome, email: prima.email } : null;
			col.segui(c, a);
		});
	});

	const nome = $derived(col.r?.presentation.productName ?? col.nome);
	/** Il nome breve dell'AI («Claude»), per le frasi sugli account. */
	const breve = $derived(col.r?.displayName ?? col.nome);
	/**
	 * Si nomina l'account che si collega? Un account aggiunto sì; quello di sempre solo dove gli account si distinguono (più di uno),
	 * come ovunque (P21): con uno solo Collega è «Collega Claude Code» e basta.
	 */
	const nominato = $derived(!!cli && (!!col.account || comeEra !== null));
	/** L'account che si sta collegando, come lo conosce l'elenco (il nome e, finito, chi è). */
	const conto = $derived(cli && nominato ? profili.conto(cli, col.account) : undefined);
	/**
	 * Le parole di Collega per un account (F20, P19): un account nuovo («Collega un altro account di Claude») o uno che c'è già e
	 * si ricollega («Collega lavoro@studio.it», «Collega Account 3»), che lo nomina.
	 */
	const titolo = $derived(
		!nominato
			? m.primo_collega_titolo({ nome })
			: nuovo
				? m.primo_collega_titolo_altro_account({ nome: breve })
				: m.primo_collega_titolo({ nome: comeEra?.nome ?? conto?.nome ?? breve })
	);
	/** Mentre la CLI dice con quale account è stato fatto l'accesso (F23). */
	const FRASE_VERIFICA = $derived(m.primo_collega_verifica());
	const FRASE_VERIFICA_LENTA = $derived(m.primo_collega_verifica_lenta());
	/** La frase del passo «Accedi» per un account: il browser può essere già collegato a un altro, e la pagina d'accesso lo userebbe. */
	const fraseAccedi = $derived(
		!nominato
			? null
			: `${
					nuovo
						? m.primo_collega_accedi_aggiungere()
						: comeEra?.email
							? m.primo_collega_accedi_con_email({ email: comeEra.email })
							: m.primo_collega_accedi_collegare({
									nome: comeEra?.nome ?? conto?.nome ?? breve
								})
				} ${m.primo_collega_avviso_browser()}`
	);
	/** Le parole di «Collegata» per un account (F20): l'indirizzo dove la CLI lo dice, se no il nome che ha preso. */
	const fraseFine = $derived(
		nominato && conto
			? col.sostituito
				? // la persona ha confermato un indirizzo diverso da quello di prima (F22, P20): si dice cosa è cambiato
					conto.nomeScelto
					? m.primo_collega_fine_ora_usa({
							nome: conto.nome,
							email: col.sostituito.email,
							prima: col.sostituito.era.email
						})
					: m.primo_collega_fine_al_posto({
							email: col.sostituito.email,
							prima: col.sostituito.era.email
						})
				: !nuovo && comeEra?.email
					? m.primo_collega_fine_di_nuovo({ nome: conto.nome })
					: conto.email && !conto.nomeScelto
						? m.primo_collega_fine_email_collegato({ email: conto.email })
						: nuovo
							? m.primo_collega_fine_nuovo({ nome: conto.nome })
							: m.primo_collega_fine_conto_collegato({ nome: conto.nome })
			: m.primo_pronta_chi_lavora({ nome })
	);

	/** La frase della fine come la si vede: con un comando di chat (`poi`) dice anche che si può riprovare la domanda. */
	const fraseFineVista = $derived(
		col.sostituito
			? poi
				? `${fraseFine} ${m.primo_collega_ora_riprova()}`
				: fraseFine
			: (poi?.frase ?? fraseFine)
	);

	/**
	 * Chiudendosi sfuma, come nel percorso (`esce(collega)`; passo 6b, difetto 10): la finestra si chiude subito, com'era, e
	 * sfuma la sua immagine (aspetto/uscita.ts), chiesta prima che il disegno cambi (`$effect.pre`: dopo, i passi sono già
	 * spariti). Sopra le Impostazioni il velo resta (è il loro).
	 */
	let uscita: Uscita | null = null;
	$effect.pre(() => {
		const d = finestra;
		const aperta = col.aperta;
		if (!d) return;
		untrack(() => {
			if (aperta) {
				uscita?.annulla();
				uscita = null;
			} else if (d.open && !uscita)
				uscita = sfumaVia(d, { velo: !ciSonoFinestreSotto(d), alFine: () => (uscita = null) });
		});
	});

	/**
	 * Risale in cima alle altre finestre, senza entrare di nuovo: le Impostazioni del registro, che stavano sopra di lei, sono
	 * tornate sotto (#392, `ui.collegaRialza`). Si richiude e si riapre; il resto (passo, campo, errore) resta com'è.
	 */
	let rialzaFatto = 0;
	$effect(() => {
		const n = ui.collegaRialza;
		const d = finestra;
		if (!d || n === rialzaFatto) return;
		rialzaFatto = n;
		if (!untrack(() => col.aperta) || !d.open) return;
		d.close();
		finestraChiusa(d);
		d.showModal();
		finestraAperta(d);
	});

	/** Chi aveva il fuoco quando la finestra si è aperta: ci torna quando si chiude, se c'è ancora. */
	let daChi: HTMLElement | null = null;
	$effect(() => {
		const d = finestra;
		if (!d) return;
		if (col.aperta && !d.open) {
			daChi = document.activeElement as HTMLElement | null;
			d.showModal();
			// entra come nel percorso (`entra(collega)` e il velo; passo 7); sopra le Impostazioni senza un secondo velo
			veloEntra(d);
			finestraAperta(d);
			entraFinestra(d);
			untrack(() => {
				const modo = col.modo;
				annuncia(
					modo
						? m.primo_collega_annuncio_modo({
								titolo,
								passo: NOMI_PASSI.accedi,
								modo: modo.label.toLowerCase()
							})
						: m.primo_collega_annuncio({ titolo, passo: NOMI_PASSI.come })
				);
			});
		} else if (!col.aperta && d.open) {
			const account = col.account;
			const c = cli;
			// un account nato adesso e lasciato a metà non resta in elenco (F20, P19): non ha un accesso da ricordare
			const nonFinito = !!account && nuovo && !col.collegata;
			const diSempre = untrack(() => comeEra !== null);
			d.close();
			finestraChiusa(d);
			col.chiusa();
			cli = null;
			if (nonFinito && c && account) {
				// il fuoco torna a «Aggiungi un account»: la riga del suo «Collega» sta per sparire
				daChi = null;
				void profili
					.rimuovi(c, account)
					.catch(() => {})
					.then(async () => {
						await tick();
						document
							.querySelector<HTMLElement>(`[data-aggiungi-account="${CSS.escape(c)}"]`)
							?.focus({ preventScroll: true });
					});
				return;
			}
			if (daChi?.isConnected) daChi.focus({ preventScroll: true });
			else if (account || diSempre)
				// l'account appena collegato ha cambiato i suoi comandi («Collega» non c'è più): il fuoco va al primo che ha (#373)
				document
					.querySelector<HTMLElement>(`[data-conto="${CSS.escape(account ?? 'base')}"] .comando`)
					?.focus({ preventScroll: true });
			daChi = null;
		}
	});

	function chiudi(): void {
		col.aperta = false;
	}

	/**
	 * «Accedi con un altro account» (F22): l'account c'era già e l'appena nato è stato tolto; si riparte da un account nuovo,
	 * nella stessa finestra. Se la cartella non si prepara, Collega si chiude e le Impostazioni dicono perché (F20).
	 */
	let altroInCorso = $state(false);
	async function altroAccount(): Promise<void> {
		const c = cli;
		if (!c || altroInCorso) return;
		altroInCorso = true;
		try {
			const id = await profili.aggiungi(c);
			ui.apriCollega(c, ui.collegaPoi, id, { nuovo: true });
		} catch {
			annuncia(m.impostazioni_conti_non_preparato({ nome: breve }));
			chiudi();
		} finally {
			altroInCorso = false;
		}
	}

	// il fuoco e l'annuncio seguono il passo di adesso: al primo comando o al campo del passo nuovo
	let ultimo = '';
	function fuocoNelPasso(): void {
		const passo = finestra?.querySelector<HTMLElement>(
			'.passo-c[data-stato="ora"], .passo-c[data-stato="errore"], .passo-c[data-stato="collegata"]'
		);
		const dove =
			passo?.querySelector<HTMLElement>('.modo[aria-checked="true"]') ??
			passo?.querySelector<HTMLElement>(
				'input:not([type="radio"]), .passo-c__comandi .comando:not([aria-disabled="true"])'
			);
		(dove ?? finestra)?.focus({ preventScroll: true });
	}
	$effect(() => {
		const a = col.adesso;
		const fatta = col.collegata;
		const chiave = fatta ? 'fine' : a ? `${a.chiave}:${a.stato}` : '';
		if (!col.aperta || !chiave || chiave === ultimo) return;
		const primo = ultimo === '';
		ultimo = chiave;
		void tick().then(() => {
			fuocoNelPasso();
			if (fatta)
				annuncia(
					nominato
						? col.sostituito
							? fraseFine
							: !nuovo && comeEra?.email
								? m.primo_collega_fine_di_nuovo({ nome: conto?.nome ?? breve })
								: m.primo_collega_account_collegato({ nome: conto?.nome ?? breve })
						: m.primo_collega_collegata({ nome })
				);
			else if (!primo && a) annuncia(a.titolo);
		});
	});
	// l'accesso c'è e si controlla con quale account è stato fatto (P21, F23): si dice a chi non vede il passo; più del solito, di nuovo
	$effect(() => {
		if (!col.aperta || !col.verifica) return;
		const testo = col.verificaLenta ? `${FRASE_VERIFICA} ${FRASE_VERIFICA_LENTA}` : FRASE_VERIFICA;
		// `annuncia` legge e scrive la coda degli annunci: fuori dall'effetto, o l'effetto rientra in sé (effect_update_depth_exceeded)
		untrack(() => annuncia(testo));
		// il comando che aveva il fuoco («Ho finito: ricontrolla») è sparito: il fuoco resta nella finestra
		void tick().then(() => {
			if (!finestra?.contains(document.activeElement) || document.activeElement === finestra)
				fuocoNelPasso();
		});
	});
	// il link arriva dopo l'apertura: se il fuoco è ancora sulla finestra, va ad «Apri la pagina»
	$effect(() => {
		if (!col.link || !col.aperta) return;
		void tick().then(() => {
			if (document.activeElement === finestra) fuocoNelPasso();
		});
	});
	$effect(() => {
		if (!col.aperta) ultimo = '';
	});

	const apri = () => ({ duration: durata('--t-entrata'), easing: curva('--curva-entrata') });
	const chiudiDentro = () => ({ duration: durata('--t-uscita'), easing: curva('--curva-uscita') });
	const erroreQui = (p: PassoCollega) => (col.errore?.passo === p.chiave ? col.errore : null);
	/** «Vedi i dettagli»: il registro sopra Collega, con la riga dell'errore aperta (D23). */
	const dettagli = () => ui.apriRegistro(col.errore?.registro ?? null, { sopra: true });
	/** Il campo del codice si vede: la pagina è aperta (o il codice è stato rifiutato). */
	const campoCodiceQui = $derived(col.paginaAperta || col.errore?.tipo === 'codice');
</script>

{#snippet frase(
	parti: readonly (string | { readonly code: string })[]
)}{#each parti as p, i (i)}{#if typeof p === 'string'}{p}{:else}<code>{p.code}</code
			>{/if}{/each}{/snippet}

<!-- D23: sul passo la frase breve; le parole della CLI vanno nel registro, e «Vedi i dettagli» porta alla riga -->
{#snippet errore(e: { titolo: string; frase?: string; tipo?: string })}
	<p class="passo-c__errore" role="alert">{e.titolo}</p>
	<!-- un altro accesso alla stessa AI (Codex: un secondo `codex login` annulla il primo): la persona ha una cosa sola da fare, e
	     la riga che lo dice si annuncia come la frase rossa, non resta una nota che il lettore di schermo salta -->
	{#if e.tipo === 'altro-accesso' && e.frase}<p role="alert">{e.frase}</p>{/if}
{/snippet}
{#snippet vediDettagli()}
	<button type="button" class="comando comando--discreto" onclick={dettagli}
		>{m.primo_collega_vedi_i_dettagli()}</button
	>
{/snippet}

{#snippet sceltaModi(etichetta: string)}
	<div class="modi" role="radiogroup" aria-label={etichetta} use:gruppo>
		{#each col.modi as m (m.id)}
			<button
				type="button"
				class="modo"
				role="radio"
				aria-checked={col.segnato === m.id}
				onclick={() => (col.segnato = m.id)}
				><span class="modo__punto" aria-hidden="true"></span><span class="modo__testo"
					><b>{m.label}</b><span>{NOTA_MODO[m.kind]}</span></span
				></button
			>
		{/each}
	</div>
{/snippet}

{#snippet campoDelCodice()}
	<form class="passo-c__dentro" onsubmit={col.mandaCodice} novalidate>
		<!-- codice rifiutato: resta l'errore sopra il campo, e la frase d'aiuto se ne va (percorso, `primo.js`; giudizio a G2-3) -->
		{#if col.errore?.tipo !== 'codice'}<p>{m.primo_collega_codice_frase()}</p>{/if}
		<label class="solo-lettore" for="{id}-codice">{m.primo_collega_codice_etichetta()}</label>
		<input
			bind:this={campoCodice}
			bind:value={col.codice}
			class="conferma__campo"
			id="{id}-codice"
			autocomplete="off"
			spellcheck="false"
			placeholder={m.primo_collega_codice_segnaposto()}
			aria-invalid={col.codiceVuoto || col.errore?.tipo === 'codice' || undefined}
			aria-describedby={col.codiceVuoto ? `${id}-codice-errore` : undefined}
			oninput={() => (col.codiceVuoto = false)}
			onpaste={() => setTimeout(col.incollato, 0)}
		/>
		{#if col.codiceVuoto}
			<p class="passo-c__errore" id="{id}-codice-errore" role="alert">
				{m.primo_collega_codice_vuoto()}
			</p>
		{/if}
		<div class="passo-c__comandi">
			<button type="submit" class="comando comando--primario">{m.primo_collega_collega()}</button>
			<button
				type="button"
				class="comando comando--discreto"
				aria-disabled={!col.link || undefined}
				onclick={() => col.link && col.apriPagina()}>{m.primo_collega_riapri()}</button
			>
			{#if col.errore?.tipo === 'codice'}{@render vediDettagli()}{/if}
		</div>
	</form>
{/snippet}

{#snippet laChiave()}
	{@const modo = col.modo!}
	{@const scelte = modo.key?.choices ?? []}
	<form class="passo-c__dentro" onsubmit={col.salvaChiave} novalidate>
		{#if scelte.length}
			<p class="passo-c__etichetta" id="{id}-dove">{m.primo_collega_dove_chiave()}</p>
			<div class="modi" role="radiogroup" aria-labelledby="{id}-dove" use:gruppo>
				{#each scelte as s (s.id)}
					<button
						type="button"
						class="modo"
						role="radio"
						aria-checked={col.scelta === s.id}
						aria-disabled={col.lavora || undefined}
						onclick={() => !col.lavora && (col.scelta = s.id)}
						><span class="modo__punto" aria-hidden="true"></span><span class="modo__testo"
							><b>{s.label}</b></span
						></button
					>
				{/each}
			</div>
		{/if}
		<label class="passo-c__etichetta" for="{id}-chiave">{m.primo_collega_chiave()}</label>
		<input
			bind:this={campoChiave}
			bind:value={col.chiave}
			class="conferma__campo"
			id="{id}-chiave"
			type={chiaveInChiaro ? 'text' : 'password'}
			autocomplete="off"
			spellcheck="false"
			placeholder={m.primo_collega_chiave_segnaposto()}
			aria-invalid={col.chiaveVuota || col.errore?.tipo === 'chiave' || undefined}
			aria-describedby={col.chiaveVuota
				? `${id}-chiave-errore`
				: modo.hint
					? `${id}-chiave-dove`
					: undefined}
			oninput={() => (col.chiaveVuota = false)}
		/>
		{#if modo.hint}<p id="{id}-chiave-dove">{@render frase(modo.hint)}</p>{/if}
		{#if col.chiaveVuota}
			<p class="passo-c__errore" id="{id}-chiave-errore" role="alert">
				{m.primo_collega_chiave_vuota()}
			</p>
		{/if}
		<div class="passo-c__comandi">
			<button type="submit" class="comando comando--primario" aria-busy={col.lavora || undefined}
				>{m.primo_collega_salva()}</button
			>
			<button
				type="button"
				class="comando comando--discreto"
				aria-pressed={chiaveInChiaro}
				onclick={() => (chiaveInChiaro = !chiaveInChiaro)}>{m.primo_collega_mostra_chiave()}</button
			>
			{#if col.errore?.tipo === 'chiave'}{@render vediDettagli()}{/if}
		</div>
	</form>
{/snippet}

<dialog
	bind:this={finestra}
	class="collega"
	aria-labelledby="{id}-titolo"
	tabindex="-1"
	oncancel={(e) => {
		e.preventDefault();
		chiudi();
	}}
>
	<div class="collega__testa">
		<p class="collega__titolo" id="{id}-titolo">{titolo}</p>
		<button
			type="button"
			class="comando comando--discreto comando--icona"
			data-chiudi-collega
			aria-label={m.primo_collega_chiudi()}
			title={m.primo_collega_chiudi()}
			onclick={chiudi}><Icona nome="chiudi" /></button
		>
	</div>

	{#if col.r}
		<ol class="collega__passi">
			{#each col.passi as p (p.chiave)}
				{@const e = erroreQui(p)}
				<li
					class="passo-c"
					data-stato={p.stato}
					data-attesa={p.chiave === 'controllo' && p.stato === 'ora' && (col.attesa || col.lavora)
						? ''
						: undefined}
					aria-current={p.stato === 'ora' ? 'step' : undefined}
				>
					<span class="passo-c__punto" aria-hidden="true"></span>
					<div>
						<p class="passo-c__nome">{p.titolo}</p>
						{#if p.chiave === 'come' && p.stato === 'fatto' && col.modo}
							<p class="passo-c__scelto">
								<span>{col.modo.label}</span>
								{#if col.modi.length > 1 && !col.collegata}
									<button type="button" class="comando comando--discreto" onclick={col.unAltroModo}
										>{m.primo_collega_altro_modo()}</button
									>
								{/if}
							</p>
						{/if}
						{#if p.stato === 'ora' || p.stato === 'errore' || p.stato === 'collegata'}
							<div class="passo-c__dentro" in:slide={apri()} out:slide={chiudiDentro()}>
								{#if p.chiave === 'come'}
									{@render sceltaModi(m.primo_collega_come_accedi({ nome }))}
									<div class="passo-c__comandi">
										<button type="button" class="comando comando--primario" onclick={col.continua}
											>{m.primo_collega_continua()}</button
										>
									</div>
								{:else if p.chiave === 'fine'}
									<p>{fraseFineVista}</p>
									<div class="passo-c__comandi">
										<button
											type="button"
											class="comando comando--primario"
											onclick={() => {
												const fa = poi?.fa;
												chiudi();
												fa?.();
											}}>{poi?.nome ?? m.primo_collega_fatto()}</button
										>
									</div>
								{:else if p.chiave === 'accedi'}
									{@const modo = col.modo!}
									{#if e?.tipo === 'browser'}
										{@render errore(e)}
										{#if col.link}<code class="passo-c__comando-file">{col.link}</code>{/if}
										<div class="passo-c__comandi">
											<button
												type="button"
												class="comando comando--primario"
												onclick={() => col.link && col.copia(col.link, 'link')}
												>{col.copiato === 'link'
													? m.primo_collega_copiato()
													: m.primo_collega_copia_link()}</button
											>
											<button
												type="button"
												class="comando comando--discreto"
												onclick={col.paginaApertaDaSe}>{m.primo_collega_ho_aperto()}</button
											>
											{@render vediDettagli()}
										</div>
									{:else if e?.tipo === 'terminale'}
										{@render errore(e)}
										<code class="passo-c__comando-file">{col.comando}</code>
										<div class="passo-c__comandi">
											<button
												type="button"
												class="comando comando--primario"
												onclick={() => {
													void col.copia(col.comando, 'comando');
													col.terminaleDaSe();
												}}
												>{col.copiato === 'comando'
													? m.primo_collega_copiato()
													: m.primo_collega_copia_comando()}</button
											>
											<button
												type="button"
												class="comando comando--discreto"
												onclick={col.terminaleDaSe}>{m.primo_collega_ho_scritto()}</button
											>
											{@render vediDettagli()}
										</div>
									{:else if e?.tipo === 'collega' || e?.tipo === 'altro-accesso'}
										{@render errore(e)}
										<div class="passo-c__comandi">
											<button type="button" class="comando comando--primario" onclick={col.riprova}
												>{m.primo_collega_riprova()}</button
											>
											{#if col.modi.length > 1}
												<button
													type="button"
													class="comando comando--discreto"
													onclick={col.unAltroModo}>{m.primo_collega_altro_modo()}</button
												>
											{/if}
											{@render vediDettagli()}
										</div>
									{:else if modo.kind === 'api-key'}
										{#if e}{@render errore(e)}{/if}
										{@render laChiave()}
									{:else if modo.kind === 'terminal'}
										<p>
											{#if modo.hint}{m.primo_collega_terminale_hint()}
												{@render frase(modo.hint)}{:else}{m.primo_collega_terminale()}{/if}
										</p>
										<code class="passo-c__comando-file">{col.comando}</code>
										<div class="passo-c__comandi">
											<button
												type="button"
												class="comando comando--primario"
												onclick={col.apriTerminale}>{m.primo_collega_apri_terminale()}</button
											>
										</div>
									{:else if modo.kind === 'link-code' && campoCodiceQui}
										{#if e}{@render errore(e)}{/if}
										{@render campoDelCodice()}
									{:else}
										<p>{m.primo_collega_browser()}</p>
										{#if fraseAccedi}
											<!-- il browser può essere già collegato a un altro account, e la pagina d'accesso lo userebbe (F20, P19) -->
											<p>{fraseAccedi}</p>
										{/if}
										<div class="passo-c__comandi">
											<button
												type="button"
												class="comando comando--primario"
												aria-disabled={!col.link || undefined}
												aria-busy={!col.link || undefined}
												onclick={() => col.link && col.apriPagina()}
												>{col.link
													? m.primo_collega_apri_pagina()
													: m.primo_collega_preparo()}</button
											>
											{#if col.link}
												<button
													type="button"
													class="comando comando--discreto"
													onclick={() => col.link && col.copia(col.link, 'link')}
													>{col.copiato === 'link'
														? m.primo_collega_copiato()
														: m.primo_collega_copia_link()}</button
												>
											{/if}
										</div>
									{/if}
								{:else if p.chiave === 'controllo'}
									{#if col.verifica && !e}
										<!-- l'accesso c'è e si controlla con quale account è stato fatto (F23): niente comandi, e non si dice «collegata» prima -->
										<p>{FRASE_VERIFICA}</p>
										{#if col.verificaLenta}<p>{FRASE_VERIFICA_LENTA}</p>{/if}
									{:else if e?.tipo === 'doppio' && col.doppione?.tipo === 'doppio' && !col.doppione.esistente}
										<!-- lo stesso account due volte (F22): non si è aggiunto di nuovo; si offre di accedere con un altro -->
										{@render errore(e)}
										<div class="passo-c__comandi">
											<button
												type="button"
												class="comando comando--primario"
												aria-busy={altroInCorso || undefined}
												onclick={altroAccount}>{m.primo_collega_accedi_altro_account()}</button
											>
											{@render vediDettagli()}
										</div>
									{:else if e?.tipo === 'doppio'}
										<!-- un account che c'era già e ha preso l'indirizzo di un altro (F22, P20): resta da collegare e non si usa; si accede di nuovo -->
										{@render errore(e)}
										<div class="passo-c__comandi">
											<button type="button" class="comando comando--primario" onclick={col.riprova}
												>{m.primo_collega_accedi_di_nuovo()}</button
											>
											{@render vediDettagli()}
										</div>
									{:else if e?.tipo === 'diverso'}
										<!-- l'indirizzo non è quello che l'account aveva e non è di un altro (F22, P20): si chiede, e senza risposta l'account non si usa.
										     Il comando principale è quello che non cambia niente -->
										{@render errore(e)}
										{#if e.frase}<p>{e.frase}</p>{/if}
										<div class="passo-c__comandi">
											<button type="button" class="comando comando--primario" onclick={col.riprova}
												>{m.primo_collega_accedi_di_nuovo()}</button
											>
											<button
												type="button"
												class="comando comando--discreto"
												aria-busy={col.lavora || undefined}
												onclick={col.usaQuesto}
												>{m.primo_collega_usa_questo({ email: col.doppione?.email ?? '' })}</button
											>
											{@render vediDettagli()}
										</div>
									{:else if e}
										{@render errore(e)}
										<div class="passo-c__comandi">
											<button type="button" class="comando comando--primario" onclick={col.riprova}
												>{m.primo_collega_riprova()}</button
											>
											{#if col.modi.length > 1}
												<button
													type="button"
													class="comando comando--discreto"
													onclick={col.unAltroModo}>{m.primo_collega_altro_modo()}</button
												>
											{/if}
											{@render vediDettagli()}
										</div>
									{:else if col.modo?.kind === 'api-key'}
										<p>{m.primo_collega_provo()}</p>
									{:else}
										<p>{m.primo_collega_ricontrollo()}</p>
										<div class="passo-c__comandi">
											<button
												type="button"
												class="comando comando--discreto"
												aria-busy={col.lavora || undefined}
												onclick={col.ricontrolla}>{m.primo_collega_ho_finito()}</button
											>
										</div>
										{#if col.nonAncora}
											<p class="passo-c__etichetta">{m.primo_collega_non_vedo()}</p>
										{/if}
									{/if}
								{/if}
							</div>
						{/if}
					</div>
				</li>
			{/each}
		</ol>
	{/if}
</dialog>

<style>
	/* il bordo che il browser dà al <dialog> si toglie con una regola che pesa zero (:where): così il bordo del disegno nei
	   colori forzati (primo.css) vale ancora (porting, passo 5: le finestre restavano senza bordo) */
	:where(.collega) {
		border: 0;
	}
	/* il <dialog> si apre con showModal() (il fondo diventa inerte da solo): qui si tolgono solo il margine e la larghezza
	   massima che il browser gli dà, perché la regola del disegno (a metà, in alto a `--collega-alto`) valga uguale. I lati
	   restano quelli del disegno: al telefono `inset: auto 0 0 0` lo fa salire dal basso, largo quanto lo schermo (con
	   «right: auto; bottom: auto» qui stava in alto a sinistra, stretto: porting, passo 5) */
	.collega {
		margin: 0;
		max-width: none;
		color: inherit;
	}
	.collega:not([open]) {
		display: none;
	}
	.collega::backdrop {
		background: var(--c-velo-fondo);
	}
	/* sopra le Impostazioni (e sotto quelle del registro) il velo è uno solo (aspetto/entrata.ts) */
	.collega:global([data-senza-velo])::backdrop {
		background: transparent;
	}
	/* il form dentro il passo: nessuna misura nuova, solo la griglia del passo */
	form.passo-c__dentro {
		margin-top: 0;
	}
</style>
