/**
 * Quanto resta dell'abbonamento (#354, `percorso-v1.8.39`). Ciò che le CLI dicono dei loro limiti, tenuto **per AI e per
 * account**: Claude lo dice dopo ogni risposta (`rate_limit_event`), Codex a inizio chat (`account/rateLimits/read`, qui anche
 * prima del primo messaggio: `cli_limiti`) e a ogni turno (`account/rateLimits/updated`). Le altre AI non dicono niente, e non
 * c'è niente da mostrare: mai un segnaposto, mai un numero inventato.
 *
 * - Una finestra è un periodo di cui la CLI dice quanto resta (in percento) e quando si rinnova. Con alcuni piani sono due (5 ore e
 *   una settimana), con altri una sola: si legge la mappa, mai due finestre presunte.
 * - L'ultima misura resta finché non passa l'ora del rinnovo della sua finestra; passata, quella finestra sparisce fino alla
 *   risposta (o alla lettura) dopo. Resta anche fra un avvio e l'altro (`localStorage`): le Impostazioni dicono di quando è.
 * - Una lettura intera sostituisce il valore di prima; una notizia (Claude a ogni risposta, Codex `updated`) si unisce, finestra
 *   per finestra: ciò che manca non è sparito, è «non disponibile» (Codex scrive `null`).
 *
 * Non sa come si disegna (`logica-senza-interfaccia.test.ts`): le parole stanno in `chat/quotaInParole.ts`.
 */
import { invoke } from '@tauri-apps/api/core';
import {
	CodexCliParser,
	type AgentEvent,
	type RateLimitsEvent,
	type RateLimitWindow
} from '@reasonance/transport-contract';
import { inTauri, type CliId } from './cli';
import { RICETTE } from './recipes';

export type TipoFinestra = 'cinque-ore' | 'settimana' | 'settimana-modello' | 'ore' | 'giorni';
export type StatoFinestra = 'allowed' | 'allowed_warning' | 'rejected';

export interface FinestraQuota {
	/** Come la CLI la chiama (`five_hour`, `seven_day`, `primary`): con l'account, la chiave dell'unione. */
	id: string;
	tipo: TipoFinestra;
	/** Il modello di una finestra settimanale sua (`opus`), se `tipo` è `settimana-modello`. */
	modello?: string;
	/** Per `ore` e `giorni`: quante. */
	durata?: number;
	/** Quanto resta, in percento (0-100). Manca se la CLI dice solo che si è vicini al limite. */
	resta?: number;
	/** Quando si rinnova (ms). */
	rinnovo?: number;
	stato?: StatoFinestra;
	/**
	 * Quando la CLI l'ha detta l'ultima volta (ms): solo per le finestre senza un'ora di rinnovo, che non scadrebbero mai; passata
	 * `ETA_MASSIMA_SENZA_RINNOVO` non dicono più niente.
	 */
	visto?: number;
}

/**
 * Una finestra di cui la CLI non dice quando si rinnova (una CLI più vecchia, senza `unifiedWindows` e senza `resetsAt`) vale 5 ore dall'ultima
 * volta che l'ha detta: quanto la più breve delle finestre di Claude, e basta una risposta (o una lettura) a rinnovarla. Prima viveva per sempre,
 * anche fra un avvio e l'altro, e «resta poco» non si toglieva più.
 */
export const ETA_MASSIMA_SENZA_RINNOVO = 5 * 3_600_000;

export interface CreditiQuota {
	saldo?: string;
	illimitati: boolean;
}

export interface MisuraQuota {
	finestre: FinestraQuota[];
	crediti?: CreditiQuota;
	/** Quando è stata fatta la misura (ms). */
	quando: number;
	/** `lettura`: l'ha chiesta Reasonance alla CLI; `risposta`: è arrivata con una risposta. */
	fonte: 'lettura' | 'risposta';
}

/** «poco» = resta il 20% o meno (si è usato l'80%), o la CLI dice che si è vicini al limite. */
export const poco = (f: FinestraQuota): boolean =>
	f.stato === 'allowed_warning' || (f.resta !== undefined && f.resta <= 20);
/** «finita» = non resta niente, o la CLI dice che il limite è raggiunto. */
export const finita = (f: FinestraQuota): boolean => f.stato === 'rejected' || f.resta === 0;

const MINUTI_CINQUE_ORE = 300;
const MINUTI_SETTIMANA = 10080;

/**
 * Una finestra della CLI, nei termini dell'app. Il nome viene dal tipo che dice Claude o dalla durata che dice Codex; una finestra
 * di cui non si sa il nome (un tipo che non conosciamo, senza durata) non si mostra: non si inventa «Periodo».
 */
export function finestraDa(w: RateLimitWindow): FinestraQuota | null {
	const base = {
		id: w.kind,
		...(w.usedPercent !== undefined
			? { resta: Math.max(0, Math.min(100, Math.round((100 - w.usedPercent) * 100) / 100)) }
			: {}),
		...(w.resetsAt !== undefined ? { rinnovo: w.resetsAt * 1000 } : {}),
		...(w.status === 'allowed' || w.status === 'allowed_warning' || w.status === 'rejected'
			? { stato: w.status }
			: {})
	} satisfies Partial<FinestraQuota>;
	if (w.kind === 'five_hour') return { ...base, tipo: 'cinque-ore' };
	if (w.kind === 'seven_day') return { ...base, tipo: 'settimana' };
	const modello = /^seven_day_([a-z0-9]+)$/i.exec(w.kind)?.[1];
	if (modello) return { ...base, tipo: 'settimana-modello', modello };
	const minuti = w.windowMinutes;
	if (minuti === undefined || minuti <= 0) return null;
	if (minuti === MINUTI_CINQUE_ORE) return { ...base, tipo: 'cinque-ore' };
	if (minuti === MINUTI_SETTIMANA) return { ...base, tipo: 'settimana' };
	if (minuti % 1440 === 0) return { ...base, tipo: 'giorni', durata: minuti / 1440 };
	return { ...base, tipo: 'ore', durata: Math.max(1, Math.round(minuti / 60)) };
}

/** Prima quella che si rinnova prima; senza un'ora, in fondo. */
export const inOrdine = (finestre: readonly FinestraQuota[]): FinestraQuota[] =>
	[...finestre].sort(
		(a, b) => (a.rinnovo ?? Number.MAX_SAFE_INTEGER) - (b.rinnovo ?? Number.MAX_SAFE_INTEGER)
	);

/**
 * Le finestre di cui il rinnovo non è ancora passato: una passata non dice più niente. Una senza un'ora di rinnovo vale
 * `ETA_MASSIMA_SENZA_RINNOVO` dall'ultima volta che la CLI l'ha detta (`visto`, o la misura intera se manca).
 */
export function vive(m: MisuraQuota | undefined, adesso: number): MisuraQuota | undefined {
	if (!m) return undefined;
	const finestre = m.finestre.filter((f) =>
		f.rinnovo === undefined
			? (f.visto ?? m.quando) + ETA_MASSIMA_SENZA_RINNOVO > adesso
			: f.rinnovo > adesso
	);
	if (!finestre.length && !m.crediti) return undefined;
	return finestre.length === m.finestre.length ? m : { ...m, finestre };
}

/**
 * Il valore nuovo dopo un evento dei limiti. Una lettura intera (`complete`) sostituisce; una notizia porta le finestre che sa e
 * le altre restano com'erano, quelle di cui il rinnovo è passato si perdono. Senza niente di nuovo da dire, `prima` com'era.
 */
export function unisci(
	prima: MisuraQuota | undefined,
	ev: RateLimitsEvent,
	fonte: MisuraQuota['fonte'],
	adesso: number
): MisuraQuota | undefined {
	const dette = ev.windows
		.map(finestraDa)
		.filter((f): f is FinestraQuota => f !== null)
		.map((f) => (f.rinnovo === undefined ? { ...f, visto: adesso } : f));
	// una finestra «allowed» senza cifre (una CLI senza `unifiedWindows` che dice solo «tutto bene») non ha niente da mostrare: ma toglie quella
	// di prima con lo stesso nome (era «poco» o «finita», adesso non lo è più), e non la sostituisce con una riga vuota
	const nuove = dette.filter((f) => !(f.stato === 'allowed' && f.resta === undefined));
	const crediti: CreditiQuota | undefined = ev.credits?.hasCredits
		? {
				illimitati: ev.credits.unlimited,
				...(ev.credits.balance !== undefined ? { saldo: ev.credits.balance } : {})
			}
		: undefined;
	if (ev.complete) {
		if (!nuove.length && !crediti) return undefined;
		return { finestre: inOrdine(nuove), ...(crediti ? { crediti } : {}), quando: adesso, fonte };
	}
	if (!dette.length && !ev.credits) return prima;
	const rimaste = (vive(prima, adesso)?.finestre ?? []).filter(
		(f) => !dette.some((n) => n.id === f.id)
	);
	// una notizia con `credits` che non ce li ha più (`hasCredits: false`) li toglie; senza `credits` restano quelli di prima
	const nuoviCrediti = ev.credits ? crediti : prima?.crediti;
	const finestre = inOrdine([...rimaste, ...nuove]);
	if (!finestre.length && !nuoviCrediti) return undefined;
	return { finestre, ...(nuoviCrediti ? { crediti: nuoviCrediti } : {}), quando: adesso, fonte };
}

const LS_QUOTA = 'reasonance-quota';
/** Gli avvisi già detti nella chat («resta poco»): uno per finestra e per rinnovo, in tutte le chat e fra un avvio e l'altro. */
const LS_DETTI = 'reasonance-quota-detti';

/** Due rinnovi della stessa finestra a meno di così sono lo stesso: la CLI li dice al secondo e può variare di poco da una risposta all'altra. */
export const TOLLERANZA_RINNOVO = 5 * 60_000;
/** Quanti avvisi già detti si tengono, al massimo (i più lontani nel tempo): la memoria non cresce. */
export const MASSIMO_DETTI = 100;

/** La chiave di un avviso detto: AI e account, finestra, e il rinnovo arrotondato al minuto. */
export const chiaveDetto = (k: string, id: string, rinnovo: number): string =>
	`${k}|${id}|${Math.round(rinnovo / 60_000)}`;

/**
 * Questo avviso è già stato detto? Lo stesso AI e account, la stessa finestra e un rinnovo entro `TOLLERANZA_RINNOVO`: con un rinnovo che varia
 * di qualche secondo (il minuto cambia) l'avviso non si ripeteva a ogni risposta solo se la chiave coincideva al millisecondo, e non coincideva.
 */
export function giaDetto(
	detti: Record<string, number>,
	k: string,
	id: string,
	rinnovo: number
): boolean {
	const prefisso = `${k}|${id}|`;
	return Object.entries(detti).some(
		([chiave, r]) => chiave.startsWith(prefisso) && Math.abs(r - rinnovo) <= TOLLERANZA_RINNOVO
	);
}

/**
 * Gli avvisi detti dopo averne aggiunto uno: quelli scaduti (la finestra si è rinnovata) e quelli della stessa finestra con un rinnovo
 * quasi uguale si tolgono, e ne restano al più `MASSIMO_DETTI` (i più lontani nel tempo).
 */
export function aggiungiDetto(
	detti: Record<string, number>,
	k: string,
	id: string,
	rinnovo: number,
	adesso: number
): Record<string, number> {
	const prefisso = `${k}|${id}|`;
	const tenuti = Object.entries(detti).filter(
		([chiave, r]) =>
			(r === 0 || r > adesso) &&
			!(chiave.startsWith(prefisso) && Math.abs(r - rinnovo) <= TOLLERANZA_RINNOVO)
	);
	tenuti.push([chiaveDetto(k, id, rinnovo), rinnovo]);
	tenuti.sort((a, b) => b[1] - a[1]);
	return Object.fromEntries(tenuti.slice(0, MASSIMO_DETTI));
}

/** Gli avvisi già detti: il rinnovo (ms) di ciascuno, per toglierli quando la finestra si è rinnovata. */
export function leggiDetti(grezzo: string | null, adesso: number): Record<string, number> {
	try {
		const v: unknown = JSON.parse(grezzo ?? '{}');
		if (!v || typeof v !== 'object') return {};
		return Object.fromEntries(
			Object.entries(v as Record<string, unknown>)
				.filter(
					(e): e is [string, number] => typeof e[1] === 'number' && (e[1] === 0 || e[1] > adesso)
				)
				.sort((a, b) => b[1] - a[1])
				.slice(0, MASSIMO_DETTI)
		);
	} catch {
		return {};
	}
}

/** Le misure ricordate: solo ciò che ha la forma giusta, e le finestre già rinnovate non si rileggono. */
export function leggiRicordate(grezzo: string | null, adesso: number): Record<string, MisuraQuota> {
	try {
		const v: unknown = JSON.parse(grezzo ?? '{}');
		if (!v || typeof v !== 'object') return {};
		const out: Record<string, MisuraQuota> = {};
		for (const [chiave, m] of Object.entries(v as Record<string, unknown>)) {
			const x = m as Partial<MisuraQuota> | null;
			if (!x || !Array.isArray(x.finestre) || typeof x.quando !== 'number') continue;
			const finestre = x.finestre.filter(
				(f): f is FinestraQuota =>
					!!f &&
					typeof f.id === 'string' &&
					typeof f.tipo === 'string' &&
					(f.rinnovo === undefined || typeof f.rinnovo === 'number') &&
					(f.visto === undefined || typeof f.visto === 'number')
			);
			const buona = vive(
				{
					finestre,
					...(x.crediti && typeof x.crediti.illimitati === 'boolean' ? { crediti: x.crediti } : {}),
					quando: x.quando,
					fonte: x.fonte === 'lettura' ? 'lettura' : 'risposta'
				},
				adesso
			);
			if (buona) out[chiave] = buona;
		}
		return out;
	} catch {
		return {};
	}
}

/** Quanto passa, al minimo, fra due letture di Codex dello stesso account (a meno che non si chieda di rifarla). */
const FRA_DUE_LETTURE = 30_000;

class Quota {
	#misure = $state.raw<Record<string, MisuraQuota>>({});
	/** L'ora, per chi guarda: cambia quando una finestra si rinnova, e le righe che la dicevano spariscono da sole. */
	#adesso = $state(Date.now());
	#timer: ReturnType<typeof setTimeout> | undefined;
	#detti: Record<string, number> = {};
	#lettureInCorso = new Set<string>();
	/** Le letture si fanno una per volta (ognuna accende una CLI), ma fuori dalla coda dei modelli: chi le chiede non aspetta. */
	#codaLetture: Promise<void> = Promise.resolve();
	#ultimaLettura = new Map<string, number>();

	constructor() {
		if (typeof localStorage === 'undefined') return;
		this.#misure = leggiRicordate(localStorage.getItem(LS_QUOTA), Date.now());
		this.#detti = leggiDetti(localStorage.getItem(LS_DETTI), Date.now());
		this.#programma();
	}

	/** La chiave di un'AI e di un account: `claude|base`, `codex|p-0123abcd`. */
	chiave(cli: CliId | string, account?: string | null): string {
		return `${cli}|${account || 'base'}`;
	}

	/** L'ultima misura che vale ancora (le finestre già rinnovate non ci sono), o niente. */
	di(cli: CliId | string, account?: string | null): MisuraQuota | undefined {
		return vive(this.#misure[this.chiave(cli, account)], this.#adesso);
	}

	/** Le finestre di un'AI e di un account, nell'ordine in cui si dicono. */
	finestre(cli: CliId | string, account?: string | null): FinestraQuota[] {
		return inOrdine(this.di(cli, account)?.finestre ?? []);
	}

	/** Un evento dei limiti arrivato con una risposta (Claude, Codex `updated`) o da una lettura. */
	applica(
		cli: CliId | string,
		account: string | null | undefined,
		ev: RateLimitsEvent,
		fonte: MisuraQuota['fonte'] = 'risposta',
		adesso: number = Date.now()
	): void {
		const k = this.chiave(cli, account);
		const nuova = unisci(this.#misure[k], ev, fonte, adesso);
		if (nuova === this.#misure[k]) return;
		const tutte = { ...this.#misure };
		if (nuova) tutte[k] = nuova;
		else delete tutte[k];
		this.#adesso = adesso;
		this.#misure = tutte;
		this.#ricorda();
		this.#programma();
	}

	/**
	 * La finestra di cui si è detto «resta poco», com'è adesso: quella con lo stesso nome e lo stesso rinnovo (entro `TOLLERANZA_RINNOVO`).
	 * `undefined` se non c'è più (si è rinnovata, o la misura dopo non la dice). Chi mostra l'avviso la chiede a ogni disegno: così sparisce da sola.
	 */
	finestraDi(
		cli: CliId | string,
		account: string | null | undefined,
		id: string,
		rinnovo: number | undefined
	): FinestraQuota | undefined {
		return this.finestre(cli, account).find(
			(f) =>
				f.id === id &&
				(rinnovo === undefined || f.rinnovo === undefined
					? f.rinnovo === rinnovo
					: Math.abs(f.rinnovo - rinnovo) <= TOLLERANZA_RINNOVO)
		);
	}

	/** Quando torna disponibile l'AI ferma: il rinnovo più lontano fra le finestre finite (se ne sono finite due, torna con l'ultima). */
	rinnovoDelLimite(cli: CliId | string, account?: string | null): number | undefined {
		const rinnovi = this.finestre(cli, account)
			.filter(finita)
			.flatMap((f) => (f.rinnovo !== undefined ? [f.rinnovo] : []));
		return rinnovi.length ? Math.max(...rinnovi) : undefined;
	}

	/**
	 * La finestra di cui dire «resta poco» nella chat, se ce n'è una che non si è ancora detta: la prima che si rinnova e che è oltre
	 * l'80% usato (o la CLI dice che si è vicini al limite), non finita (al 100% c'è l'errore del limite). **Una volta per finestra e
	 * per rinnovo**: la si segna detta, in tutte le chat e fra un avvio e l'altro; dopo il rinnovo ricomincia.
	 */
	daAvvisare(cli: CliId | string, account?: string | null): FinestraQuota | undefined {
		const k = this.chiave(cli, account);
		const f = this.finestre(cli, account).find(
			(x) =>
				poco(x) &&
				!finita(x) &&
				x.rinnovo !== undefined &&
				!giaDetto(this.#detti, k, x.id, x.rinnovo)
		);
		if (!f || f.rinnovo === undefined) return undefined;
		this.#detti = aggiungiDetto(this.#detti, k, f.id, f.rinnovo, Date.now());
		try {
			if (typeof localStorage !== 'undefined')
				localStorage.setItem(LS_DETTI, JSON.stringify(this.#detti));
		} catch {
			// senza spazio l'avviso si ripete al prossimo avvio: meglio di un avviso perso
		}
		return f;
	}

	/** Dimentica un account (rimosso dalle Impostazioni): la sua misura non è più di nessuno. */
	dimentica(cli: CliId | string, account: string): void {
		const k = this.chiave(cli, account);
		if (!(k in this.#misure)) return;
		const tutte = { ...this.#misure };
		delete tutte[k];
		this.#misure = tutte;
		this.#ricorda();
	}

	/** Per le prove: tutto da capo. */
	azzera(): void {
		this.#misure = {};
		this.#detti = {};
		this.#ultimaLettura.clear();
		this.#ricorda();
		try {
			if (typeof localStorage !== 'undefined') localStorage.removeItem(LS_DETTI);
		} catch {
			// niente
		}
	}

	/**
	 * Chiede i limiti alla CLI senza scrivere un messaggio (`cli_limiti`, gratis): solo per le AI che li dicono prima di una risposta
	 * (Codex, col suo app-server). Una per volta e non più di una ogni 30 secondi per account, a meno che `forza`. Ciò che va storto
	 * (nessun accesso ChatGPT, la CLI che non risponde) non è un errore da dire: la misura di prima resta com'è.
	 */
	async leggi(cli: CliId, account?: string | null, forza = false): Promise<void> {
		if (!inTauri()) return;
		if (!RICETTE.find((r) => r.cliId === cli)?.sessionServer) return;
		const k = this.chiave(cli, account);
		if (this.#lettureInCorso.has(k)) return;
		const ultima = this.#ultimaLettura.get(k);
		if (!forza && ultima !== undefined && Date.now() - ultima < FRA_DUE_LETTURE) return;
		this.#lettureInCorso.add(k);
		this.#ultimaLettura.set(k, Date.now());
		const fatta = this.#codaLetture.then(() => this.#leggiDavvero(cli, account, k));
		this.#codaLetture = fatta;
		return fatta;
	}

	async #leggiDavvero(cli: CliId, account: string | null | undefined, k: string): Promise<void> {
		try {
			const risultato = await invoke<unknown>(
				'cli_limiti',
				account ? { cli, profile: account } : { cli }
			);
			if (!risultato) return;
			// la risposta della CLI, com'è: la stessa che arriva a chat cominciata, letta dallo stesso lettore del contratto
			const eventi: AgentEvent[] = new CodexCliParser('limiti', 'quota').push(
				JSON.stringify({ risposta: 'account/rateLimits/read', result: risultato })
			);
			for (const e of eventi)
				if (e.type === 'rate_limits') this.applica(cli, account, e, 'lettura');
		} catch {
			// niente da dire: resta la misura di prima, o nessuna
		} finally {
			this.#lettureInCorso.delete(k);
		}
	}

	#ricorda(): void {
		try {
			if (typeof localStorage !== 'undefined')
				localStorage.setItem(LS_QUOTA, JSON.stringify(this.#misure));
		} catch {
			// senza spazio la misura vale solo fino alla chiusura
		}
	}

	/** Fa muovere l'ora quando la prima finestra si rinnova: la riga che la diceva sparisce senza che nessuno tocchi niente. */
	#programma(): void {
		clearTimeout(this.#timer);
		const rinnovi = Object.values(this.#misure)
			.flatMap((m) =>
				m.finestre.map((f) => f.rinnovo ?? (f.visto ?? m.quando) + ETA_MASSIMA_SENZA_RINNOVO)
			)
			.filter((r) => r > Date.now());
		if (!rinnovi.length) return;
		// un `setTimeout` non regge più di ~24 giorni; una finestra di una settimana ci sta
		const fra = Math.min(Math.min(...rinnovi) - Date.now() + 250, 2 ** 31 - 1);
		this.#timer = setTimeout(() => {
			this.#adesso = Date.now();
			this.#programma();
		}, fra);
	}
}

export const quota = new Quota();
