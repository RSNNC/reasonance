<script lang="ts">
	/**
	 * Il cancello d'avvio (#296): sonda tutte le AI del computer alla pari, in parallelo, e lascia entrare appena una è
	 * pronta, cioè con l'accesso (#351), o c'è una chiave. Gli esiti vanno in `startupState`, che il menu del modello
	 * legge. La finestra c'è sempre e la sua barra del titolo resta viva (si trascina, si riduce, si chiude: `ui.cancello`
	 * spegne solo il corpo dell'app); sopra, finché serve, il primo avvio. Al primissimo avvio il benvenuto si mostra
	 * anche se un'AI è già pronta: si entra scegliendola. Fuori da Tauri (le prove nel browser) si entra subito.
	 */
	import { onMount, untrack, type Snippet } from 'svelte';
	import {
		inTauri,
		probeChannel,
		deriveStartupStatus,
		TUTTE_LE_CLI,
		type CliId,
		type CliProbe,
		type StartupStatus
	} from '../transport/cli';
	import { preferences } from '../preferences.svelte';
	import { sceltaDellaCli } from '../chat/modelSelection';
	import { startupState } from '../transport/startupState.svelte';
	import { profili } from '../transport/profili.svelte';
	import { m } from '../paraglide/messages.js';
	import type { Doppione } from '../transport/collega.svelte';
	import PrimoAvvio from './primo/PrimoAvvio.svelte';
	import Collega from './primo/Collega.svelte';
	import Annunciatore from '../aspetto/Annunciatore.svelte';
	import { ui } from '../lavoro/stato.svelte';

	let { children }: { children: Snippet } = $props();

	const BENVENUTO = 'reasonance.benvenuto';
	const tauri = inTauri();
	let status = $state<StartupStatus>(tauri ? 'loading' : 'ready');
	let busy = $state(false);
	let dentro = $state(!tauri || hoGiaVisto());
	function hoGiaVisto(): boolean {
		try {
			return localStorage.getItem(BENVENUTO) === 'si';
		} catch {
			return true;
		}
	}
	function entra(cli?: CliId) {
		try {
			localStorage.setItem(BENVENUTO, 'si');
		} catch {
			/* niente: al prossimo avvio si rivede */
		}
		// «Usa Codex» è una scelta: la chat nuova parte con Codex (#351), non con la prima che risponde
		if (cli) preferences.setUltimaAi(sceltaDellaCli(cli));
		status = 'ready';
		dentro = true;
	}

	async function sonda() {
		busy = true;
		preferences.init();
		// gli account (#373, F22, P21): finché non si è guardato chi sono, una chat con l'account di sempre aspetta (`Turno.invia`)
		for (const cli of profili.cliConProfili(TUTTE_LE_CLI)) profili.aspettaControllo(cli);
		const api = preferences.anyApiModelEnabled();
		const fatte: CliProbe[] = [];
		let mancano = TUTTE_LE_CLI.length;
		if (status !== 'ready') status = deriveStartupStatus(fatte, api, mancano);
		await Promise.all(
			TUTTE_LE_CLI.map((cli) =>
				probeChannel(cli).then((p) => {
					mancano -= 1;
					fatte.push(p);
					startupState.setCliProbe(p);
					if (status !== 'ready') status = deriveStartupStatus(fatte, api, mancano);
				})
			)
		);
		busy = false;
		// i modelli veri di ogni AI pronta (#350), finite le sonde
		startupState.chiediModelli(TUTTE_LE_CLI);
		// gli account aggiunti (#373): per le AI che ne hanno, si leggono finite le sonde
		for (const cli of profili.cliConProfili(TUTTE_LE_CLI))
			if (startupState.cliDetected(cli))
				void profili.carica(cli).then(() => {
					// quello di sempre senza accesso ma un account aggiunto sì: l'AI funziona, e il cancello non chiude fuori nessuno
					if (status !== 'ready' && profili.alcunoPronto(cli)) status = 'ready';
				});
			else profili.senzaControllo(cli);
	}
	/**
	 * Un account si è appena collegato e la CLI ha detto chi è (#373, F22, P20, P21): l'indirizzo torna? `profili` lo ha già giudicato
	 * (`#controlla`, a ogni controllo, per ogni account: anche quello di sempre, `account` null): se non torna, l'account non è in uso
	 * (resta «Serve l'accesso.») e qui si dice a Collega.
	 * - è di un altro account della stessa AI: un account appena nato si toglie, con la sua cartella (e il login appena fatto); uno che
	 *   si ricollega c'era già, con le sue chat nella sua cartella: resta, da collegare, e non si usa (quello di sempre non si toglie mai);
	 * - non è quello che l'account aveva (e non è di un altro): Collega chiede se usarlo al suo posto.
	 */
	async function doppione(cli: CliId, account: string | null): Promise<Doppione | null> {
		const r = profili.rifiuto(cli, account);
		if (!r) return null;
		// com'era l'account prima: il suo nome non cambia (l'indirizzo nuovo non si è ricordato)
		const c = profili.conto(cli, account);
		const era = {
			nome: c?.nome ?? account ?? m.transport_profili_account_del_computer(),
			email: c?.email ?? null
		};
		if (r.tipo === 'diverso') {
			const d = profili.diverso(cli, account);
			return d ? { tipo: 'diverso', email: d.email, era: { nome: era.nome, email: d.era } } : null;
		}
		const d = profili.doppione(cli, account);
		if (!d) return null;
		if (!account || !ui.collegaNuovo)
			return { tipo: 'doppio', ...d, esistente: true, tolto: false, era };
		let tolto = true;
		try {
			await profili.rimuovi(cli, account);
		} catch {
			// la cartella non si toglie: resta una riga «Serve l'accesso.» (non si usa), meglio di un accesso nascosto su disco
			tolto = false;
		}
		return { tipo: 'doppio', ...d, esistente: false, tolto, era };
	}

	/** «Usa nuovo@altro.it»: la persona ha confermato che l'account ora è quello che la pagina d'accesso ha dato (F22, P20). `false` se non si può (P21). */
	async function accetta(cli: CliId, account: string | null): Promise<boolean> {
		return profili.accetta(cli, account);
	}

	/** Dopo aver controllato: Reasonance usa questo account? Collega non dice «collegata» di uno che non si usa (F23). */
	function inUso(cli: CliId, account: string | null): boolean {
		if (!profili.haProfili(cli)) return startupState.cliReady(cli);
		const c = profili.conto(cli, account);
		return c ? c.stato === 'pronto' : account === null && startupState.cliReady(cli);
	}

	/** «Collega» dice che l'accesso c'è (#200): si ricontrolla quella CLI sola, e il benvenuto o le Impostazioni lo
	 *  vedono subito («Trovata e collegata.», «Usa Claude»). */
	async function collegata(cli: CliId, account: string | null) {
		// un account aggiunto (#373): si ricontrolla lui, e si legge chi è e quali modelli ha; la sonda dell'AI è quella di
		// sempre e non cambia
		if (account) {
			await profili.dopoCollegamento(cli, account);
			// un account che Reasonance non usa (l'indirizzo non torna, F22) non apre il cancello a nessuno
			if (status !== 'ready' && profili.alcunoPronto(cli)) status = 'ready';
			return;
		}
		// la sonda può dire «pronta» prima che si sia guardato chi è l'account: una chat partita in quei secondi aspetta il giudizio
		// (`turno` → `controlloFinito`), che `carica` sblocca alla fine (giudizio-373-quater)
		profili.aspettaControllo(cli);
		const p = await probeChannel(cli);
		startupState.setCliProbe(p);
		// quello di sempre (F22, P21): chi è, e se è l'account giusto, prima di dire che è pronto e di chiedere i suoi modelli
		await profili.dopoCollegamento(cli, null);
		startupState.chiediModelli([cli]);
		if (status !== 'ready' && (startupState.cliReady(cli) || profili.alcunoPronto(cli)))
			status = 'ready';
	}

	// onMount, non $effect: `sonda` legge `status` e un effetto la rilancerebbe a ogni esito.
	onMount(() => {
		if (tauri) void sonda();
	});

	const sopra = $derived(tauri && (!dentro || status !== 'ready'));
	// l'app sa che il cancello è sopra e spegne il suo corpo, non la barra del titolo: la finestra si chiude, si riduce
	// e si trascina anche dal benvenuto. Subito, prima del primo disegno, e poi a ogni cambio.
	ui.cancello = untrack(() => sopra);
	$effect.pre(() => {
		ui.cancello = sopra;
		// il foglio del primo avvio (`:root[data-benvenuto]`) nasconde il corpo della finestra e mostra il benvenuto
		document.documentElement.toggleAttribute('data-benvenuto', sopra);
		ui.primoAvvio = sopra ? primo : null;
	});
	$effect(() => {
		// già visto il benvenuto e un'AI è pronta: si entra senza fermarsi
		if (status === 'ready' && hoGiaVisto()) dentro = true;
	});
</script>

{#if status === 'ready' || tauri}
	<div class="corpo-app">{@render children()}</div>
{/if}
{#snippet primo()}
	<PrimoAvvio
		{status}
		{busy}
		onRicontrolla={sonda}
		onEntra={entra}
		onChiave={() => {
			entra();
			ui.apriImpostazioni('chiave');
		}}
	/>
{/snippet}
<!-- fuori dal corpo dell'app: dietro il cancello il corpo è spento, e la finestra con lui -->
<Collega
	bind:cli={ui.collega}
	account={ui.collegaAccount}
	nuovo={ui.collegaNuovo}
	poi={ui.collegaPoi}
	oncollegata={collegata}
	ondoppione={doppione}
	inuso={inUso}
	onaccetta={accetta}
/>
<!-- l'annunciatore c'è sempre, anche sopra il benvenuto: il primo annuncio non si perde -->
<Annunciatore />

<style>
	.corpo-app {
		display: contents;
	}
</style>
