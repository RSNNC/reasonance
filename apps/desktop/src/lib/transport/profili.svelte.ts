/**
 * Gli account della stessa AI (#373, D27, `percorso-v1.8.7`): chi usa tre account Claude vuole vedere con quale è
 * collegato e scegliere con quale lavora ogni chat. Ogni CLI tiene il suo accesso in una cartella di configurazione che
 * la sua ricetta sa spostare (`profiles.env`: Claude `CLAUDE_CONFIG_DIR`, Codex `CODEX_HOME`); un account aggiunto è una
 * cartella nostra (`profili.rs`), e quello che la CLI ha già sul computer resta il suo («Account del computer»).
 *
 * Qui sta ciò che l'interfaccia sa degli account: l'elenco (dal lato Rust), chi è ciascuno secondo la CLI (l'indirizzo e
 * l'abbonamento, dove la CLI lo dice: Claude), se ha l'accesso, e i nomi. Non sa niente di come si disegna
 * (`logica-senza-interfaccia.test.ts`). Solo le AI che dichiarano `profiles` nella ricetta hanno account; per le altre
 * quattro (e per Gemini, da verificare su una CLI vera) l'app non mostra niente (D19: solo ciò che sa fare).
 *
 * L'account si nomina solo dove ce n'è più d'uno: con un solo account non cambia niente nel menu né nella chat.
 */
import { invoke } from '@tauri-apps/api/core';

import { accessoCli, inTauri, type CliId } from './cli';
import { registra, registraErrore } from '../registro.svelte';
import { ricetta } from './recipes';
import { startupState } from './startupState.svelte';
import { m } from '../paraglide/messages.js';

/** Un account aggiunto, come lo tiene il lato Rust (`profili.rs`, `Profilo`). */
export interface ProfiloSalvato {
	id: string;
	nome: string | null;
	/** Il numero del nome di serie («Account 2»): fissato alla nascita, non cambia se se ne toglie un altro. */
	numero?: number;
}

/** Gli account di una CLI, come li tiene il lato Rust (`ElencoCli`): il nome dato a quello di sempre e gli aggiunti. */
export interface ElencoSalvato {
	base: string | null;
	profili: ProfiloSalvato[];
}

/** Chi è l'account secondo la CLI (`cli_account`); niente se la CLI non lo dice o non c'è accesso. */
export interface ChiDice {
	email: string | null;
	plan: string | null;
	organization: string | null;
}

/**
 * Perché Reasonance non usa un account anche se la CLI dice che ha l'accesso (#373, F22, P20, P21): **una regola sola, per ogni
 * account** (quello di sempre, la cartella di serie della CLI, e gli aggiunti) e per ogni lettura di chi è (la fine di Collega, il
 * controllo all'avvio, ogni «Ricontrolla»). Il login sbagliato resta nella cartella dell'account (toglierlo vorrebbe un «esci» per
 * account che la ricetta non dichiara; quello di sempre non è nemmeno nostro), ma l'account resta «Serve l'accesso.»: nel menu è «da
 * collegare», la sua riga dice perché, e nessuna chat parte con lui (`turno.svelte.ts`).
 * - `doppio`: l'indirizzo che dice la CLI è di un altro account della stessa AI (il browser era collegato a lui);
 * - `diverso`: non è quello che l'account aveva e non è di un altro: chi lo ha ricollegato ha cambiato account. Si usa solo se la
 *   persona lo conferma (`accetta`): mai cambiare in silenzio l'abbonamento che pagano le chat di un account.
 * Si giudica solo dove gli account si distinguono: con un solo account (solo quello di sempre) non c'è nessun altro da confondere.
 */
export interface Rifiuto {
	tipo: 'doppio' | 'diverso';
	/** L'indirizzo che la CLI ha detto. */
	email: string;
	/** `doppio`: l'altro account che ce l'ha (`null` = quello di sempre). */
	con?: string | null;
	/** `diverso`: l'indirizzo che l'account aveva. */
	era?: string;
	/** Tutto ciò che la CLI ha detto di chi è: se la persona conferma, diventa quello che si ricorda. */
	dice: ChiDice;
}

export type StatoConto = 'cerca' | 'pronto' | 'accesso';

/** Un account di una AI, come lo vede l'interfaccia. */
export interface Conto {
	cli: CliId;
	/** L'id dell'account aggiunto; `null` = quello che la CLI ha già sul computer. */
	id: string | null;
	/** Come si chiama: il nome scelto, l'indirizzo, o «Account del computer» / «Account 2». */
	nome: string;
	/** Il nome scelto dalla persona, se c'è. */
	nomeScelto: string | null;
	email: string | null;
	/** L'abbonamento in parole («Pro», «Max»), dove la CLI lo dice. */
	piano: string | null;
	base: boolean;
	stato: StatoConto;
	/** La frase sotto il nome: l'indirizzo se il nome è un altro, l'abbonamento, da dove viene; o «Serve l'accesso.». */
	nota: string;
}

const chiave = (cli: CliId, id: string | null): string => `${cli}|${id ?? ''}`;

/**
 * Chi era ogni account l'ultima volta che la CLI l'ha detto, ricordato fra un avvio e l'altro: un account che perde l'accesso
 * (il login scade) non deve cambiare nome da un giorno all'altro («lavoro@studio.it» → «Account 2»), perché con quel nome la
 * persona lo ha scelto, e «Collega lavoro@studio.it» si capisce. È un indirizzo, non una credenziale: le credenziali restano
 * nella cartella dell'account, e Reasonance non le legge mai.
 */
const LS_NOTI = 'reasonance-account-noti';
function leggiNoti(): Record<string, ChiDice | null> {
	if (typeof localStorage === 'undefined') return {};
	try {
		const v: unknown = JSON.parse(localStorage.getItem(LS_NOTI) ?? '{}');
		if (!v || typeof v !== 'object') return {};
		const buoni: Record<string, ChiDice | null> = {};
		for (const [k, x] of Object.entries(v)) {
			const d = x as Partial<ChiDice> | null;
			if (d && typeof d === 'object' && (typeof d.email === 'string' || typeof d.plan === 'string'))
				buoni[k] = {
					email: typeof d.email === 'string' ? d.email : null,
					plan: typeof d.plan === 'string' ? d.plan : null,
					organization: typeof d.organization === 'string' ? d.organization : null
				};
		}
		return buoni;
	} catch {
		return {};
	}
}
function salvaNoti(noti: Record<string, ChiDice | null>): void {
	try {
		localStorage.setItem(LS_NOTI, JSON.stringify(noti));
	} catch {
		// senza spazio si rilegge al prossimo accesso
	}
}
const maiuscola = (t: string): string => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;

/** Il nome senza badare alle maiuscole né agli spazi ai lati: per dire se due account si chiamano uguale. */
const confronto = (n: string): string => n.trim().toLowerCase();

/** Il nome di serie di un account (D27, F19): l'indirizzo dove la CLI lo dice; se no, «Account del computer», «Account 2». */
function nomeDiSerie(base: boolean, email: string | null, numero: number): string {
	return (
		email ??
		(base
			? m.transport_profili_account_del_computer()
			: m.transport_profili_account_numero({ numero }))
	);
}

/**
 * La nota sotto il nome di un account che Reasonance non usa (F22, P21): perché resta «Serve l'accesso.». `el` per il nome scelto
 * all'altro account (non si può chiedere a `conti()`, che la sta costruendo).
 */
function notaRifiuto(r: Rifiuto, el: ElencoSalvato): string {
	if (r.tipo === 'diverso')
		return m.transport_profili_nota_diverso({
			email: r.email,
			era: r.era ?? m.transport_profili_un_altro()
		});
	const scelto =
		r.con === null || r.con === undefined ? el.base : el.profili.find((p) => p.id === r.con)?.nome;
	return scelto
		? m.transport_profili_nota_doppio_come({ email: r.email, nome: scelto })
		: m.transport_profili_nota_doppio({ email: r.email });
}

/** Perché Reasonance non usa un account, per il registro (D23: le parole del sistema vanno lì). `base` = quello di sempre. */
function perche(r: Rifiuto, base = false): string {
	const fuori = base ? `\n${m.transport_profili_perche_fuori({ email: r.email })}` : '';
	return r.tipo === 'diverso'
		? `${m.transport_profili_perche_diverso({ email: r.email, era: r.era ?? m.transport_profili_un_altro() })}${fuori}`
		: `${m.transport_profili_perche_doppio({ email: r.email })}${fuori}`;
}
const frasePerche = (nome: string, r: Rifiuto): string =>
	r.tipo === 'diverso'
		? m.transport_profili_non_usa_diverso({
				nome,
				email: r.email,
				era: r.era ?? m.transport_profili_un_altro()
			})
		: m.transport_profili_non_usa_doppio({ nome, email: r.email });

export class Profili {
	/** Gli elenchi del lato Rust, per CLI; assente = non ancora letto (o la CLI non ha account). */
	elenchi = $state<Partial<Record<string, ElencoSalvato>>>({});
	/** Chi è ogni account, secondo la CLI (l'ultima volta che l'ha detto). `null` = la CLI non lo dice. */
	info = $state<Record<string, ChiDice | null>>(leggiNoti());
	/** L'accesso di ogni account aggiunto (quello di sempre lo dice la sonda dell'avvio). */
	accesso = $state<Record<string, 'cerca' | 'si' | 'no'>>({});
	/** Gli account (anche quello di sempre: la chiave senza id) che hanno l'accesso ma che Reasonance non usa, e perché (F22): valgono come «Serve l'accesso.». */
	rifiuti = $state<Record<string, Rifiuto>>({});

	#coda: Promise<void> = Promise.resolve();
	/** Per CLI: chi aspetta che il primo controllo degli account dell'avvio sia finito (`aspettaControllo`), e come lo si sblocca. */
	#inAttesa: Partial<Record<string, { finito: Promise<void>; sblocca: () => void }>> = {};

	/** La CLI può avere più account? Lo dice la sua ricetta (`profiles`), solo dove si è provata la CLI vera. */
	haProfili = (cli: CliId): boolean => ricetta(cli).profiles !== undefined;

	/** Le CLI che hanno account. */
	cliConProfili = (tutte: readonly CliId[]): CliId[] => tutte.filter(this.haProfili);

	/** Gli account di una CLI, quello di sempre per primo. Vuoto se non ne ha o non si sono ancora letti. */
	conti = (cli: CliId): Conto[] => {
		const el = this.elenchi[cli];
		if (!el || !this.haProfili(cli)) return [];
		const riga = (id: string | null, scelto: string | null, numero: number): Conto => {
			const base = id === null;
			const dice = this.info[chiave(cli, id)] ?? null;
			const stato: StatoConto = base ? this.#statoBase(cli) : this.#statoAggiunto(cli, id);
			// l'indirizzo resta anche se l'accesso è scaduto (il nome non cambia); l'abbonamento solo se c'è l'accesso
			const email = stato === 'cerca' ? null : (dice?.email ?? null);
			const piano = stato === 'pronto' && dice?.plan ? maiuscola(dice.plan) : null;
			const nome = scelto ?? nomeDiSerie(base, email, numero);
			const rifiuto = this.rifiuti[chiave(cli, id)];
			const nota =
				stato === 'accesso'
					? rifiuto
						? notaRifiuto(rifiuto, el)
						: m.transport_profili_serve_accesso()
					: stato === 'cerca'
						? m.transport_profili_controllo()
						: [
								scelto && email,
								piano && m.transport_profili_abbonamento({ piano }),
								base ? m.transport_profili_gia_collegato() : m.transport_profili_aggiunto_qui()
							]
								.filter((x): x is string => !!x)
								.join(' · ');
			return { cli, id, nome, nomeScelto: scelto, email, piano, base, stato, nota };
		};
		return [
			riga(null, el.base, 1),
			...el.profili.map((p, i) => riga(p.id, p.nome, p.numero && p.numero > 1 ? p.numero : i + 2))
		];
	};

	conto = (cli: CliId, id: string | null | undefined): Conto | undefined =>
		this.conti(cli).find((c) => c.id === (id ?? null));

	/** Più di un account: solo allora l'account si nomina (nel menu, nella frase della testata, negli errori). */
	piuDiUno = (cli: CliId): boolean => this.conti(cli).length > 1;

	/** Il nome di un account, se la CLI ne ha più d'uno; se no `undefined` (l'account non si nomina). */
	nomeSeServe = (cli: CliId, id: string | null | undefined): string | undefined =>
		this.piuDiUno(cli) ? this.conto(cli, id)?.nome : undefined;

	/** L'account c'è ancora? Una chat col suo account tolto resta da leggere (C29). */
	esiste = (cli: CliId, id: string | null | undefined): boolean =>
		!id || this.elenchi[cli]?.profili.some((p) => p.id === id) === true;

	/** Perché Reasonance non usa questo account, se non lo usa (F22). `null` = quello di sempre. */
	rifiuto = (cli: CliId, id: string | null | undefined): Rifiuto | undefined =>
		this.rifiuti[chiave(cli, id ?? null)];

	/** Reasonance non usa questo account (nessuna chat parte con lui) anche se la CLI dice che ha l'accesso? Vale anche per quello di sempre. */
	bloccato = (cli: CliId, id: string | null | undefined): boolean =>
		this.rifiuti[chiave(cli, id ?? null)] !== undefined;

	/**
	 * Lo stesso account collegato due volte (F22): l'account `id` ha l'indirizzo di un altro account della stessa AI (la pagina
	 * d'accesso ha usato il browser già collegato a lui). `null` se non c'è un altro con quell'indirizzo, o se la CLI non dice
	 * chi è (Codex): senza indirizzo non si può dire. Il nome dell'altro account è quello di adesso.
	 */
	doppione = (
		cli: CliId,
		id: string | null
	): { email: string; nome: string; scelto: string | null } | null => {
		const r = this.rifiuti[chiave(cli, id)];
		if (r?.tipo !== 'doppio') return null;
		const altro = this.conto(cli, r.con);
		return { email: r.email, nome: altro?.nome ?? r.email, scelto: altro?.nomeScelto ?? null };
	};

	/**
	 * L'indirizzo che la CLI ha detto non è quello che l'account aveva e non è di un altro account (F22, P20): da confermare. `era`
	 * è l'indirizzo di prima, `nome` come si chiamava (il nome scelto, o l'indirizzo, o «Account 3»).
	 */
	diverso = (
		cli: CliId,
		id: string | null
	): { email: string; era: string; nome: string; scelto: string | null } | null => {
		const r = this.rifiuti[chiave(cli, id)];
		if (r?.tipo !== 'diverso' || !r.era) return null;
		const c = this.conto(cli, id);
		return { email: r.email, era: r.era, nome: c?.nome ?? r.era, scelto: c?.nomeScelto ?? null };
	};

	/** Almeno un account pronto: l'AI si può offrire anche se quello di sempre ha perso l'accesso. */
	alcunoPronto = (cli: CliId): boolean => this.conti(cli).some((c) => c.stato === 'pronto');

	#statoBase(cli: CliId): StatoConto {
		const sonda = startupState.clis[cli];
		if (!sonda) return 'cerca';
		return sonda.ready ? 'pronto' : 'accesso';
	}

	#statoAggiunto(cli: CliId, id: string | null): StatoConto {
		const a = this.accesso[chiave(cli, id)];
		return a === 'si' ? 'pronto' : a === 'no' ? 'accesso' : 'cerca';
	}

	/** Un account con questo nome c'è già (senza badare alle maiuscole)? `escludi` è quello che si sta rinominando. */
	nomeUsato = (cli: CliId, nome: string, escludi: string | null): boolean =>
		this.conti(cli).some((c) => c.id !== escludi && confronto(c.nome) === confronto(nome));

	/** Il nome che la persona sta scrivendo va bene? La frase d'errore, o `null` (F21). */
	controllaNome = (cli: CliId, id: string | null, nome: string): string | null => {
		if (!nome.trim()) return m.transport_profili_scrivi_nome();
		if (this.nomeUsato(cli, nome, id)) return m.transport_profili_nome_usato();
		return null;
	};

	// ── leggere ──

	/** Legge gli account di una CLI (se ne ha) e, uno alla volta, se hanno l'accesso e chi sono. */
	carica = (cli: CliId): Promise<void> => {
		if (!inTauri() || !this.haProfili(cli)) return Promise.resolve();
		this.#coda = this.#coda.then(() => this.#caricaOra(cli)).catch(() => {});
		return this.#coda;
	};

	async #caricaOra(cli: CliId): Promise<void> {
		try {
			const el = await invoke<ElencoSalvato>('cli_profili', { cli });
			this.elenchi = { ...this.elenchi, [cli]: el };
			// quello di sempre per primo, poi gli aggiunti: ogni account si legge e si giudica allo stesso modo (F22, P21)
			await this.#controlla(cli, null);
			for (const p of el.profili) await this.#controlla(cli, p.id);
		} finally {
			this.#sblocca(cli);
		}
	}

	/**
	 * Chi aspetta il primo controllo degli account di una CLI, all'avvio (P21): finché non è finito, l'account di sempre vale per quello
	 * che dice la sonda, e una chat partita in quei secondi userebbe un login che non si è ancora guardato. Lo chiede `Cancello` prima
	 * delle sonde; lo sblocca la fine di `carica` (o `senzaControllo`, se la CLI non c'è).
	 */
	aspettaControllo = (cli: CliId): void => {
		if (!inTauri() || !this.haProfili(cli) || this.#inAttesa[cli]) return;
		let sblocca: () => void = () => {};
		const finito = new Promise<void>((ok) => (sblocca = ok));
		this.#inAttesa[cli] = { finito, sblocca };
	};

	/** La CLI non c'è: niente da controllare (P21). */
	senzaControllo = (cli: CliId): void => this.#sblocca(cli);

	#sblocca(cli: CliId): void {
		const a = this.#inAttesa[cli];
		if (!a) return;
		delete this.#inAttesa[cli];
		a.sblocca();
	}

	/**
	 * Una chat sta per partire con un account di `cli`: se il primo controllo degli account non è ancora finito, lo si aspetta (P21), ma
	 * non più di `massimo` millisecondi: una CLI che non risponde non deve fermare le chat (vale ciò che si sapeva).
	 */
	controlloFinito = async (cli: CliId, massimo = 8000): Promise<void> => {
		const a = this.#inAttesa[cli];
		if (!a) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		await Promise.race([a.finito, new Promise<void>((ok) => (timer = setTimeout(ok, massimo)))]);
		clearTimeout(timer);
	};

	/**
	 * Legge chi è un account e lo giudica (F22, P21), quello di sempre (`id` null) come gli aggiunti. L'accesso di quello di sempre lo
	 * dice la sonda dell'avvio (`startupState.cliProntaGrezza`: com'è uscita dalla CLI, non com'è vista dall'app); quello di un account
	 * aggiunto si chiede alla CLI nella sua cartella.
	 */
	async #controlla(cli: CliId, id: string | null): Promise<void> {
		const k = chiave(cli, id);
		let pronto: boolean;
		if (id === null) pronto = startupState.cliProntaGrezza(cli);
		else {
			if (this.accesso[k] === undefined) this.accesso = { ...this.accesso, [k]: 'cerca' };
			pronto = (await accessoCli(cli, id).catch(() => ({ ready: false, detail: null }))).ready;
		}
		if (!pronto) {
			this.#senzaRifiuto(cli, id);
			if (id !== null) this.accesso = { ...this.accesso, [k]: 'no' };
			return;
		}
		// l'accesso c'è: ma è l'account giusto? Lo dice la CLI (dove sa dirlo); il login nella cartella può essere di un altro (P20)
		const dice = await this.#chiDice(cli, id);
		// la CLI dice che l'accesso c'è ma non risponde a «chi è» (una lettura che fallisce o scade): se l'account era fermato resta fermato, vale ciò che si sapeva
		if (!dice && this.rifiuti[k] !== undefined) return;
		const rifiuto = dice ? this.#giudica(cli, id, dice) : null;
		if (rifiuto) {
			// non si ricorda l'indirizzo nuovo (l'account resta con il suo nome), non si chiedono i suoi modelli, e non si usa
			this.#rifiuta(cli, id, rifiuto);
			return;
		}
		this.#senzaRifiuto(cli, id);
		if (dice) this.#ricorda(cli, id, dice);
		if (id === null) return; // i modelli di quello di sempre li chiede la sonda dell'avvio, che sa se è in uso
		this.accesso = { ...this.accesso, [k]: 'si' };
		// i suoi modelli: dipendono dal suo abbonamento (si chiedono dopo, una CLI alla volta)
		startupState.chiediModelliConto(cli, id);
	}

	/** Reasonance non usa questo account: lo dice la riga («Serve l'accesso. È collegato con …»), il menu, e la chat non parte. */
	#rifiuta(cli: CliId, id: string | null, rifiuto: Rifiuto): void {
		const k = chiave(cli, id);
		const prima = this.rifiuti[k];
		this.rifiuti = { ...this.rifiuti, [k]: rifiuto };
		if (id === null) startupState.segnaNonInUso(cli, perche(rifiuto, true));
		else this.accesso = { ...this.accesso, [k]: 'no' };
		// una riga del registro la prima volta e a ogni cambio, non a ogni controllo (D23: chi cerca perché trova la frase)
		if (!prima || prima.tipo !== rifiuto.tipo || prima.email !== rifiuto.email)
			registra(
				m.registro_area_account(),
				frasePerche(this.conto(cli, id)?.nome ?? m.transport_profili_un_account(), rifiuto),
				perche(rifiuto, id === null)
			);
	}

	#senzaRifiuto(cli: CliId, id: string | null): void {
		const k = chiave(cli, id);
		if (id === null) startupState.segnaNonInUso(cli, null);
		if (this.rifiuti[k] === undefined) return;
		const { [k]: _r, ...altri } = this.rifiuti;
		this.rifiuti = altri;
	}

	/** Gli altri account della stessa AI (quello di sempre e gli aggiunti), senza `id`. */
	#altri(cli: CliId, id: string | null): (string | null)[] {
		return [null, ...(this.elenchi[cli]?.profili.map((p) => p.id) ?? [])].filter((x) => x !== id);
	}

	/**
	 * Di chi è l'indirizzo `email`, tra gli altri account di `cli`? L'indirizzo che si ricorda, anche se quell'account ha perso l'accesso.
	 * Un account fermato perché ha l'indirizzo di un altro non conta come «proprietario» SOLO se l'indirizzo che ricorda è proprio quello
	 * doppio (una memoria sporca, di prima di P21): l'altro, quello vero, non deve restare bloccato per colpa sua. Se ricorda il SUO
	 * indirizzo (Account 3 è studio@rossi.it, il login è finito per sbaglio su marta@casa.it), studio@rossi.it resta suo: aggiungerlo di
	 * nuovo darebbe due righe uguali (giudizio-373-quater). `undefined` = di nessuno.
	 */
	#diChi(cli: CliId, id: string | null, email: string): string | null | undefined {
		const mia = email.toLowerCase();
		return this.#altri(cli, id).find((altro) => {
			const k = chiave(cli, altro);
			const ricorda = this.info[k]?.email?.toLowerCase();
			if (ricorda !== mia) return false;
			const r = this.rifiuti[k];
			return !(r?.tipo === 'doppio' && r.email.toLowerCase() === ricorda);
		});
	}

	/**
	 * L'account `id` (di sempre, o aggiunto) ha l'accesso e la CLI dice che è `dice`: va bene? Non va bene se quell'indirizzo è di un altro
	 * account della stessa AI (`doppio`), o se non è quello che l'account aveva (`diverso`). Senza indirizzo (la CLI non lo dice, o
	 * l'account non ne aveva) non si può dire, e va bene. **Con un solo account** (solo quello di sempre) non si giudica niente: non c'è
	 * nessun altro da confondere, e chi cambia login dal terminale non deve trovarsi fermato.
	 */
	#giudica(cli: CliId, id: string | null, dice: ChiDice): Rifiuto | null {
		const email = dice.email;
		if (!email) return null;
		if ((this.elenchi[cli]?.profili.length ?? 0) === 0) return null;
		const altro = this.#diChi(cli, id, email);
		if (altro !== undefined) return { tipo: 'doppio', email, con: altro, dice };
		const era = this.info[chiave(cli, id)]?.email;
		if (era && era.toLowerCase() !== email.toLowerCase())
			return { tipo: 'diverso', email, era, dice };
		return null;
	}

	/** Chi è l'account secondo la CLI, se la CLI lo dice; niente se non lo dice o non risponde (vale ciò che si sapeva). */
	async #chiDice(cli: CliId, id: string | null): Promise<ChiDice | null> {
		if (!ricetta(cli).account) return null; // la CLI non lo dice (Codex): l'account ha il nome che gli dà la persona
		return invoke<ChiDice | null>('cli_account', id ? { cli, profile: id } : { cli }).catch(
			() => null
		);
	}

	#ricorda(cli: CliId, id: string | null, dice: ChiDice): void {
		this.info = { ...this.info, [chiave(cli, id)]: dice };
		salvaNoti(this.info);
	}

	/**
	 * «Collega» ha finito su un account (#373): lo si ricontrolla, e se ha l'accesso si legge chi è, lo si giudica (F22) e si chiedono i
	 * suoi modelli. Per quello di sempre l'accesso è quello della sonda, che chi ha chiamato ha già rifatto: si rileggono tutti, perché
	 * ricollegare uno può cambiare l'esito di un altro (l'indirizzo che l'altro non ha più).
	 */
	dopoCollegamento = async (cli: CliId, id: string | null): Promise<void> => {
		if (id === null) {
			await this.carica(cli);
			return;
		}
		this.#coda = this.#coda.then(() => this.#controlla(cli, id)).catch(() => {});
		await this.#coda;
	};

	/**
	 * «Usa nuovo@altro.it» (F22, P20): la persona ha confermato che l'account ora è quello che la CLI dice. L'indirizzo nuovo diventa
	 * quello che si ricorda, l'account torna pronto e si chiedono i suoi modelli. Solo per `diverso`: un `doppio` non si può accettare
	 * (sarebbe lo stesso account due volte).
	 */
	accetta = async (cli: CliId, id: string | null): Promise<boolean> => {
		const k = chiave(cli, id);
		const r = this.rifiuti[k];
		if (r?.tipo !== 'diverso') return false;
		// nel frattempo l'indirizzo può essere diventato di un altro account (anche lui ha confermato lo stesso): sarebbe lo stesso account due volte
		const altro = this.#diChi(cli, id, r.email);
		if (altro !== undefined) {
			this.#rifiuta(cli, id, { tipo: 'doppio', email: r.email, con: altro, dice: r.dice });
			return false;
		}
		this.#ricorda(cli, id, r.dice);
		this.#senzaRifiuto(cli, id);
		if (id === null) startupState.chiediModelli([cli]);
		else {
			this.accesso = { ...this.accesso, [k]: 'si' };
			startupState.chiediModelliConto(cli, id);
		}
		return true;
	};

	/** La chat ha detto che un account ha perso l'accesso (#200): da adesso è «da collegare» nel menu e nelle Impostazioni. */
	segnaAccessoPerso = (cli: CliId, id: string): void => {
		this.accesso = { ...this.accesso, [chiave(cli, id)]: 'no' };
	};

	// ── cambiare ──

	/**
	 * «Aggiungi un account» (F20): l'account nasce subito, una cartella sua, e «Collega» si apre su di lui. Rifiuta con la
	 * frase della persona se la cartella non si può preparare: le parole del sistema vanno nel registro (D23), e
	 * l'errore porta l'id della sua riga per «Vedi i dettagli».
	 */
	aggiungi = async (cli: CliId): Promise<string> => {
		try {
			const p = await invoke<ProfiloSalvato>('cli_profilo_nuovo', { cli });
			const el = this.elenchi[cli] ?? { base: null, profili: [] };
			this.elenchi = { ...this.elenchi, [cli]: { ...el, profili: [...el.profili, p] } };
			this.accesso = { ...this.accesso, [chiave(cli, p.id)]: 'no' };
			this.nonPreparato = { ...this.nonPreparato, [cli]: undefined };
			return p.id;
		} catch (e) {
			const nome = ricetta(cli).presentation.productName;
			const riga = registraErrore(
				m.registro_area_account(),
				m.transport_profili_non_preparato({ nome }),
				String(e)
			);
			this.nonPreparato = { ...this.nonPreparato, [cli]: riga };
			throw new Error(String(e), { cause: e });
		}
	};

	/** Per CLI, l'id della riga del registro dell'ultimo account che non si è potuto preparare (F20). */
	nonPreparato = $state<Partial<Record<string, number | undefined>>>({});

	/** «Cambia nome» (F21). Il nome non cambia niente nell'account: lo vede solo chi usa Reasonance. */
	rinomina = async (cli: CliId, id: string | null, nome: string): Promise<void> => {
		const errore = this.controllaNome(cli, id, nome);
		if (errore) throw new Error(errore);
		const pulito = nome.trim();
		await invoke('cli_profilo_nome', { cli, ...(id ? { profile: id } : {}), nome: pulito });
		const el = this.elenchi[cli];
		if (!el) return;
		this.elenchi = {
			...this.elenchi,
			[cli]:
				id === null
					? { ...el, base: pulito }
					: {
							...el,
							profili: el.profili.map((p) => (p.id === id ? { ...p, nome: pulito } : p))
						}
		};
	};

	/** «Rimuovi l'account» (F21): Reasonance dimentica l'accesso; l'account resta dov'è. Quello di sempre non si toglie. */
	rimuovi = async (cli: CliId, id: string): Promise<void> => {
		await invoke('cli_profilo_togli', { cli, profile: id });
		const el = this.elenchi[cli];
		if (!el) return;
		this.elenchi = {
			...this.elenchi,
			[cli]: { ...el, profili: el.profili.filter((p) => p.id !== id) }
		};
		const { [chiave(cli, id)]: _a, ...accessi } = this.accesso;
		const { [chiave(cli, id)]: _i, ...infos } = this.info;
		this.accesso = accessi;
		this.info = infos;
		this.#senzaRifiuto(cli, id);
		salvaNoti(infos);
	};
}

export const profili = new Profili();
