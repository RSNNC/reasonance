/**
 * Stato d'avvio condiviso (#209, fetta 0): l'esito della sonda di OGNI canale CLI,
 * consultabile fuori dal gate — claude è una voce come le altre. Serve alla chat per
 * NON offrire un canale che non c'è (es. «Claude (abbonamento)» senza CLI pronta, o
 * una CLI non installata): un canale offerto ma rotto è peggio di un canale assente.
 *
 * In browser-dev (MockAdapter) non c'è check: il costruttore finge claude pronta
 * (comportamento storico) e AppShell finge le altre, per la parità col mock.
 * Dentro Tauri è StartupGate a riempire la mappa con le sonde vere.
 */
import type { ApiProviderId } from '../preferences.svelte';
import { RICETTE } from './recipes';
import { quota } from './quota.svelte';
import {
	browserDevProbe,
	chiaveModelli,
	inTauri,
	modelliCli,
	type CliId,
	type CliProbe,
	type ModelloCli
} from './cli';

/**
 * L'ultimo elenco dei modelli di ogni CLI, ricordato fra un avvio e l'altro: la CLI ci mette qualche secondo a dirlo
 * (Claude lancia i suoi hook), e senza il menu aperto subito mostrava per un attimo gli alias di sempre e poi cambiava
 * sotto il cursore. All'avvio vale quello di ieri, finché la CLI non dice quello di oggi.
 */
const LS_MODELLI = 'reasonance-modelli-cli';
export function leggiModelli(): Partial<Record<string, readonly ModelloCli[]>> {
	// (nel browser-dev la chiave non si scrive mai: `setModelli` arriva solo dalle sonde vere)
	if (typeof localStorage === 'undefined') return {};
	try {
		const v: unknown = JSON.parse(localStorage.getItem(LS_MODELLI) ?? '{}');
		if (!v || typeof v !== 'object') return {};
		// solo ciò che ha la forma giusta: un valore rovinato non deve mettere voci vuote nel menu
		const buoni: Partial<Record<string, readonly ModelloCli[]>> = {};
		for (const [cli, lista] of Object.entries(v)) {
			if (!Array.isArray(lista)) continue;
			buoni[cli] = lista.filter(
				(m): m is ModelloCli =>
					!!m && typeof m.id === 'string' && !!m.id && typeof m.nome === 'string'
			);
		}
		return buoni;
	} catch {
		return {};
	}
}

class StartupState {
	/**
	 * Sonda per-CLI, **come la vede il resto dell'app**: voce assente = sonda non (ancora) conclusa. Se Reasonance ha deciso di non
	 * usare l'account di sempre di una CLI (#373, F22, P21: l'indirizzo che la CLI dice è di un altro account, o non è quello che era e
	 * la persona non ha confermato) la sua sonda dice «non pronta», con la stessa forma di un accesso perso: il menu, le Impostazioni,
	 * il cancello e la chat lo trattano come «Serve l'accesso.» senza saperne il motivo. La sonda com'è uscita dalla CLI sta in
	 * `#grezze` (`cliProntaGrezza`).
	 */
	clis = $state<Partial<Record<CliId, CliProbe>>>({});
	#grezze: Partial<Record<CliId, CliProbe>> = {};
	#nonInUso: Partial<Record<CliId, string>> = {};

	/**
	 * Provider API con una chiave REALMENTE presente nel backend (keychain).
	 * In chat un provider API compare SOLO se ha davvero la chiave: non basta avere modelli
	 * abilitati in `enabledModels` (localStorage). Senza questo gate un provider configurato
	 * in un test e poi svuotato — o una chiave sparita col keychain tra due sessioni — resta
	 * un «fantasma» nel menu (es. «Groq» offerto senza chiave). La sonda gira in AppShell
	 * all'avvio e viene aggiornata da ProviderSettings a ogni salva/rimuovi chiave.
	 * `undefined`/assente = non ancora confermato → il gate lo tratta come «non disponibile».
	 */
	apiKeyed = $state<Partial<Record<ApiProviderId, boolean>>>({});

	/**
	 * I modelli che ogni CLI pronta offre (#350), chiesti a lei stessa appena la sonda la trova pronta (e a ogni
	 * ricontrollo): così il menu ha i modelli veri dell'account, non una lista scritta qui che invecchia. Assente o
	 * vuoto = il menu usa i suoi (per Claude gli alias di sempre, per le altre solo Automatico).
	 */
	modelli = $state<Partial<Record<string, readonly ModelloCli[]>>>(leggiModelli());

	constructor() {
		if (!inTauri()) this.setCliProbe(browserDevProbe('claude'));
	}

	setCliProbe(probe: CliProbe): void {
		this.#grezze[probe.cli] = probe;
		this.#applica(probe.cli);
	}

	/**
	 * Reasonance non usa l'account di sempre di questa CLI anche se la CLI dice che ha l'accesso (#373, F22, P21): `perche` è la frase
	 * per il registro. `null` lo rimette in uso. Una sonda nuova non lo cambia: lo decide chi ha letto chi è l'account (`profili`).
	 */
	segnaNonInUso(cli: CliId, perche: string | null): void {
		if (perche === null) delete this.#nonInUso[cli];
		else this.#nonInUso[cli] = perche;
		this.#applica(cli);
	}

	/** La CLI dice che ha l'accesso (la sonda com'è uscita), anche se Reasonance non usa quell'account (`segnaNonInUso`). */
	cliProntaGrezza(cli: CliId): boolean {
		return this.#grezze[cli]?.ready ?? false;
	}

	#applica(cli: CliId): void {
		const grezza = this.#grezze[cli];
		if (!grezza) return;
		const perche = this.#nonInUso[cli];
		this.clis = {
			...this.clis,
			[cli]:
				perche !== undefined && grezza.ready ? { ...grezza, ready: false, detail: perche } : grezza
		};
	}

	private coda: Promise<void> = Promise.resolve();
	/**
	 * Chiede i modelli alle CLI pronte, **una alla volta e dopo le sonde** (#350): Claude per dirli si lancia con i suoi
	 * hook, Codex scrive centinaia di KB. Partite insieme alle sonde rallentavano quelle ancora in corso, e sul PC
	 * vecchio è l'avvio che si sente. Nel frattempo vale l'elenco dell'avvio prima.
	 */
	chiediModelli(clis: readonly CliId[]): void {
		if (!inTauri()) return;
		for (const cli of clis.filter((c) => this.cliReady(c)))
			this.coda = this.coda.then(() =>
				modelliCli(cli)
					.then((m) => this.setModelli(cli, m))
					.catch(() => {}) // senza elenco restano i modelli di sempre
					// quanto resta dell'abbonamento (#354), per le AI che lo dicono prima di una risposta (Codex): parte dopo i modelli, ma **fuori
					// dalla coda**: senza `await` la lettura (fino a 12 s per account) non ritarda i modelli della CLI dopo di lei; di una per volta
					// si occupa lo store (`quota.leggi`)
					.then(() => {
						void quota.leggi(cli);
					})
			);
	}

	/**
	 * I modelli di un account aggiunto (#373): dipendono dall'abbonamento (Max ha Opus, Pro no), quindi si chiedono alla CLI
	 * nella cartella di quell'account, e si ricordano con la chiave `<cli>@<account>`.
	 */
	chiediModelliConto(cli: CliId, account: string): void {
		if (!inTauri()) return;
		this.coda = this.coda.then(() =>
			modelliCli(cli, account)
				.then((m) => this.setModelli(chiaveModelli(cli, account), m))
				.catch(() => {})
				// fuori dalla coda, come sopra
				.then(() => {
					void quota.leggi(cli, account);
				})
		);
	}

	/**
	 * Il modello che «Automatico» passa a una CLI la cui ricetta dice `automatic: "first-listed"` (Codex, RSNNC/reasonance#2):
	 * il primo dell'elenco che la CLI ha detto, per quell'account. `undefined` = nessun flag, decide la CLI (anche quando
	 * il suo elenco non è ancora arrivato).
	 */
	modelloDiAutomatico(cli: CliId, account?: string | null): ModelloCli | undefined {
		const r = RICETTE.find((x) => x.cliId === cli);
		if (r?.modelList?.automatic !== 'first-listed') return undefined;
		return this.modelli[chiaveModelli(cli, account)]?.find((x) => !x.automatico);
	}

	/**
	 * I livelli di ragionamento di un modello (#417), come li ha detti la CLI, e il suo livello di serie quando lo dice.
	 * «Automatico» (`default`) ha quelli della voce di Automatico della CLI (Claude), o del modello che passa (Codex,
	 * `first-listed`); se la CLI non dice quale modello risponde (opencode), nessuno. Vuoto = il controllo non c'è.
	 */
	livelliDi(
		cli: CliId,
		modello: string | undefined,
		account?: string | null
	): { livelli: readonly string[]; predefinito?: string } {
		const lista =
			(account ? this.modelli[chiaveModelli(cli, account)] : undefined) ?? this.modelli[cli];
		if (!lista?.length) return { livelli: [] };
		const voce =
			(modello ?? 'default') === 'default'
				? (lista.find((x) => x.automatico) ?? this.modelloDiAutomatico(cli, account))
				: lista.find((x) => x.id === modello && !x.automatico);
		return {
			livelli: voce?.livelli ?? [],
			...(voce?.livello_predefinito ? { predefinito: voce.livello_predefinito } : {})
		};
	}

	/** Il nome che la CLI dà a un suo modello («GPT-6.3 Astra»), se è in uno degli elenchi; se no, `undefined`. */
	nomeDalleCli(id: string): string | undefined {
		for (const lista of Object.values(this.modelli))
			for (const m of lista ?? []) if (m.id === id) return m.nome;
		return undefined;
	}

	setModelli(cli: CliId | string, modelli: readonly ModelloCli[]): void {
		this.modelli = { ...this.modelli, [cli]: modelli };
		try {
			localStorage.setItem(LS_MODELLI, JSON.stringify(this.modelli));
		} catch {
			// senza spazio si chiedono di nuovo al prossimo avvio
		}
	}

	/** Il canale può condurre una chat ADESSO? (per claude include il login) */
	cliReady(cli: CliId): boolean {
		return this.clis[cli]?.ready ?? false;
	}

	/** La CLI è installata sul sistema? */
	cliDetected(cli: CliId): boolean {
		return this.clis[cli]?.detect.installed ?? false;
	}

	/** Installata ma più vecchia della minima della ricetta (#378): non si lancia. */
	cliTroppoVecchia(cli: CliId): boolean {
		return this.clis[cli]?.detect.tooOld === true;
	}

	setApiKeyed(provider: ApiProviderId, has: boolean): void {
		this.apiKeyed = { ...this.apiKeyed, [provider]: has };
	}
}

export const startupState = new StartupState();
