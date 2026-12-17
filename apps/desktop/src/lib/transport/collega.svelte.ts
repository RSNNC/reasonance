/**
 * «Collega» (#200), senza il disegno (porting del design system, passo 0: uscito da `Collega.svelte`): la macchina dei
 * passi per collegare una CLI dall'app. I passi li dichiara la ricetta della CLI (`login.methods`); qui si eseguono con
 * il motore del login (`login.ts`, `login.rs`) e si dice a che punto si è: quale passo è fatto, quale è adesso, quale
 * dopo, quale è fermo. Non sa niente di Claude o di Codex: sa i quattro modi (link e codice, link e attesa, chiave,
 * terminale). D24 (design system `percorso-v1.5.1`): per la persona il percorso è uno solo, uguale per ogni CLI, in
 * quattro passi, «Come accedi», «Accedi», «Controllo l'accesso», «Collegata»; il modo cambia solo che cosa c'è dentro
 * «Accedi». Gli errori (D23) sono frasi brevi, le stesse per tutte; le parole della CLI vanno nel registro, e l'errore
 * porta l'id della sua riga per «Vedi i dettagli».
 *
 * L'ultimo passo, «Collegata», si accende quando l'accesso c'è davvero (`cli_access`), non quando il comando dice di
 * aver finito. Nel terminale l'accesso si ricontrolla da solo ogni 3 secondi, per al massimo 15 minuti.
 *
 * Non sa come si disegna (`tests/logica-senza-interfaccia.test.ts`): la finestra, i campi e il fuoco restano nella
 * schermata, che dà gli agganci per il fuoco nel campo del codice e della chiave.
 */
import {
	LOGIN_FAIL_CAUSES,
	type LoginFailCause,
	type LoginMethod
} from '@reasonance/addon-contract';
import type { CliId } from './cli';
import { registra, registraErrore } from '../registro.svelte';
import { ricetta } from './recipes';
import { ultimaRiga, type EventoLogin, type MotoreLogin } from './login';
import { m } from '../paraglide/messages.js';

/** Reasonance aspetta al massimo 15 minuti (`DURATA_MASSIMA` in login.rs). */
export const ATTESA_MASSIMA = 15 * 60;
/** Ogni quanto si ricontrolla l'accesso mentre la persona lavora altrove (browser, terminale). */
export const OGNI = 3000;
/** Dopo quanto, mentre si controlla con quale account è stato fatto l'accesso, Collega dice che ci mette più del solito (F23). */
export const ATTESA_VERIFICA_LENTA = 5000;

/**
 * `errore`: il passo non è riuscito, e lo dice lui, con il recupero accanto (design system, B3).
 * `collegata`: l'ultimo passo, quando l'accesso c'è davvero.
 */
export type StatoPasso = 'fatto' | 'ora' | 'dopo' | 'errore' | 'collegata';
/** I quattro passi, uguali per tutte le CLI (D24). */
export type ChiavePasso = 'come' | 'accedi' | 'controllo' | 'fine';
/** Che cosa non è andato dentro «Accedi»: decide il recupero accanto alla frase. */
export type TipoErrore =
	| 'browser'
	| 'codice'
	| 'chiave'
	| 'terminale'
	| 'collega'
	| 'altro-accesso'
	| 'doppio'
	| 'diverso';
/**
 * Un errore detto sul suo passo: `titolo` la frase breve (la stessa per ogni CLI), `parole` ciò che ha detto la CLI o il
 * sistema (va nel registro, D23), `registro` l'id della riga per «Vedi i dettagli».
 */
export type ErroreCollega = {
	passo: ChiavePasso;
	tipo: TipoErrore;
	titolo: string;
	/** Una seconda frase, sotto il titolo: dove si deve scegliere (`diverso`, F22) e dove la persona ha una cosa sola da fare
	 *  (`altro-accesso`). */
	frase?: string;
	parole: string | null;
	registro?: number;
};

/** Com'era l'account prima di Collega: come si chiamava (il nome scelto, l'indirizzo, «Account 3») e l'indirizzo che aveva, se ne aveva uno. */
export interface EraAccount {
	nome: string;
	email: string | null;
}

/**
 * L'indirizzo che la pagina d'accesso ha dato non torna (#373, F22; P20). `email` è quell'indirizzo.
 * - `doppio`: è di un altro account della stessa AI (`nome` come si chiama, `scelto` il nome che gli ha dato la persona). Se
 *   l'account era nuovo (`esistente: false`) si è tolto, con la sua cartella (`tolto: false` se la cartella non si è potuta
 *   togliere); se c'era già (`esistente: true`) resta «Serve l'accesso.» e Reasonance non lo usa.
 * - `diverso`: l'account c'era già, aveva un altro indirizzo (`era.email`) e quello di adesso non è di nessun altro account:
 *   Collega chiede se usarlo al suo posto, e senza risposta l'account non si usa.
 */
export type Doppione =
	| {
			tipo: 'doppio';
			email: string;
			nome: string;
			scelto: string | null;
			esistente: boolean;
			tolto: boolean;
			era: EraAccount;
	  }
	| { tipo: 'diverso'; email: string; era: EraAccount & { email: string } };

/**
 * Le parole di Collega per un indirizzo che non torna (F22, CONTENUTI): la frase sul passo «Controllo l'accesso», la seconda
 * frase dove si deve scegliere, e ciò che va nel registro (D23). `breve` è il nome breve dell'AI («Claude»).
 */
export function paroleDoppione(
	d: Doppione,
	breve: string
): { titolo: string; frase?: string; parole: string } {
	const esito = m.transport_collega_esito_collegata({ modo: d.email });
	if (d.tipo === 'diverso') {
		// un account che si chiama come il suo indirizzo non ha un nome da mettere fra virgolette
		const senzaNome = d.era.nome === d.era.email;
		return {
			titolo: senzaNome
				? m.transport_collega_diverso_titolo({ email: d.email, era: d.era.email })
				: m.transport_collega_diverso_titolo_nome({
						email: d.email,
						nome: d.era.nome,
						era: d.era.email
					}),
			frase: senzaNome
				? m.transport_collega_diverso_frase({ email: d.email })
				: m.transport_collega_diverso_frase_nome({ nome: d.era.nome, email: d.email }),
			parole: `${esito}\n${m.transport_collega_diverso_registro({ nome: d.era.nome, era: d.era.email, email: d.email })}`
		};
	}
	if (!d.esistente)
		return {
			titolo: d.scelto
				? m.transport_collega_doppio_nuovo_come({ email: d.email, breve, scelto: d.scelto })
				: m.transport_collega_doppio_nuovo({ email: d.email, breve }),
			parole: `${esito}\n${
				d.tolto
					? m.transport_collega_doppio_tolto({ email: d.email, nome: d.nome })
					: m.transport_collega_doppio_non_tolto({ email: d.email, nome: d.nome })
			}`
		};
	// l'account che c'era già si dice con l'indirizzo, o «Lavoro» tra virgolette se è un nome (non l'indirizzo dell'account)
	const eraIndirizzo = !!d.era.email && d.era.nome === d.era.email;
	const parti = { email: d.email, breve, era: d.era.nome };
	return {
		titolo: d.scelto
			? eraIndirizzo
				? m.transport_collega_doppio_esistente_come({ ...parti, scelto: d.scelto })
				: m.transport_collega_doppio_esistente_come_nome({ ...parti, scelto: d.scelto })
			: eraIndirizzo
				? m.transport_collega_doppio_esistente(parti)
				: m.transport_collega_doppio_esistente_nome(parti),
		parole: `${esito}\n${m.transport_collega_doppio_registro({ email: d.email, nome: d.nome, era: d.era.nome })}`
	};
}

export interface PassoCollega {
	chiave: ChiavePasso;
	titolo: string;
	stato: StatoPasso;
}

/** I nomi dei passi, gli stessi per tutte (D24). */
export const NOMI_PASSI: Record<ChiavePasso, string> = {
	get come() {
		return m.transport_collega_passo_come();
	},
	get accedi() {
		return m.transport_collega_passo_accedi();
	},
	get controllo() {
		return m.transport_collega_passo_controllo();
	},
	get fine() {
		return m.transport_collega_passo_fine();
	}
};
/** La nota sotto ogni modo: dipende solo dal tipo, la stessa frase per tutte le CLI. */
export const NOTA_MODO: Record<LoginMethod['kind'], string> = {
	get 'link-code'() {
		return m.transport_collega_nota_browser();
	},
	get 'link-wait'() {
		return m.transport_collega_nota_browser();
	},
	get 'api-key'() {
		return m.transport_collega_nota_chiave();
	},
	get terminal() {
		return m.transport_collega_nota_terminale();
	}
};

/**
 * La nota sotto un modo (#391). Una chiave che la CLI riceve una volta e conserva da sé (`key.via: 'stdin'`, Codex la salva
 * nei suoi file) non sta nel portachiavi: la nota lo dice con il nome dell'AI. Quella che passa per l'ambiente la tiene
 * Reasonance, nel portachiavi del sistema.
 */
export function notaModo(modo: LoginMethod, nome: string): string {
	if (modo.kind === 'api-key' && modo.key?.via === 'stdin')
		return m.transport_collega_nota_chiave_cli({ nome });
	return NOTA_MODO[modo.kind];
}

/** Ciò che la macchina riceve dalla finestra. Si leggono sempre da qui: con i getter restano vivi. */
export interface PropsCollega {
	motore: MotoreLogin;
	/** L'accesso c'è: chi apre la finestra aggiorna le sonde. `account` è l'account aggiunto che si è collegato (#373), `null`
	 *  se è quello di sempre. */
	oncollegata?: ((cli: CliId, account: string | null) => void | Promise<void>) | undefined;
	/**
	 * Un account si è appena collegato (#373, F22, P21): l'indirizzo che ha preso torna? Chi apre la finestra lo sa (l'elenco degli
	 * account). Vale per ogni account, anche quello di sempre (`account` null). Se è di un altro account: un account appena nato si
	 * toglie, con la sua cartella; uno che c'era già resta da collegare e non si usa. Se non è quello che l'account aveva: va chiesto
	 * (P20). E lo dice qui.
	 */
	ondoppione?:
		| ((cli: CliId, account: string | null) => Doppione | null | Promise<Doppione | null>)
		| undefined;
	/**
	 * L'account si usa (P21)? Si chiede dopo `oncollegata` e `ondoppione`, prima di dire «Collegata»: se la CLI poi non lo dà per pronto
	 * (l'accesso non risulta più) Collega non lo dice collegato. Senza, vale che si usa.
	 */
	inuso?: ((cli: CliId, account: string | null) => boolean) | undefined;
	/**
	 * «Usa nuovo@altro.it» (F22, P20): la persona ha confermato che l'account ora è quello che la pagina d'accesso ha dato. Chi apre la
	 * finestra lo ricorda e lo rimette in uso; `false` se non si può (nel frattempo l'indirizzo è di un altro account: P21).
	 */
	onaccetta?:
		((cli: CliId, account: string | null) => boolean | void | Promise<boolean | void>) | undefined;
}

/** Ciò che tocca lo schermo, e quindi fa la schermata. */
export interface AgganciCollega {
	/** Il fuoco nel campo del codice (dopo aver aperto la pagina d'accesso). */
	fuocoCodice?: () => void;
	/** Il fuoco nel campo della chiave (dopo una chiave rifiutata, o vuota). */
	fuocoChiave?: () => void;
}

export class Collegamento {
	#p: PropsCollega;
	#agganci: AgganciCollega;

	// ── la CLI e i suoi modi ──
	aperta = $state(false);
	mostrata = $state<CliId | null>(null);
	/** L'account aggiunto che si sta collegando (#373, l'id di `profili.rs`); `null` = l'accesso di sempre. Il percorso è lo
	 *  stesso (D24): cambiano il titolo, una frase nel passo «Accedi» e le parole di «Collegata», che sono della finestra. */
	account = $state<string | null>(null);
	r = $derived(this.mostrata ? ricetta(this.mostrata) : null);
	nome = $derived(this.r?.displayName ?? '');
	modi = $derived<readonly LoginMethod[]>(this.r?.login?.methods ?? []);
	/** Il modo scelto («Continua»): da qui in poi si accede. `null`: si sceglie ancora. */
	modo = $state<LoginMethod | null>(null);
	/** Il modo segnato nell'elenco di «Come accedi», prima di «Continua». */
	segnato = $state<string | null>(null);

	// ── lo stato del login in corso ──
	#generazione = 0;
	#idLogin: string | null = null;
	link = $state<string | null>(null);
	paginaAperta = $state(false);
	chiedeCodice = $state(false);
	codice = $state('');
	/** Il codice è partito verso la CLI: adesso si controlla l'accesso. */
	codiceMandato = $state(false);
	/** «Collega» con il campo vuoto: lo si dice vicino al campo, e il fuoco ci resta. */
	codiceVuoto = $state(false);
	/** Il codice è arrivato prima che la CLI lo chiedesse: parte appena lo chiede. */
	#codiceInAttesa = false;
	chiave = $state('');
	/** «Salva e collega» con il campo vuoto. */
	chiaveVuota = $state(false);
	/** La chiave è partita: si prova. */
	chiaveMandata = $state(false);
	scelta = $state<string | null>(null);
	/** Un comando è partito e aspettiamo lui (invio del codice, la chiave, il controllo). */
	lavora = $state(false);
	/** Aspettiamo la persona dall'altra parte (browser, terminale): il punto respira. */
	attesa = $state(false);
	#righe: string[] = [];
	#errore = $state<ErroreCollega | null>(null);
	/**
	 * L'errore del passo (D23): la persona vede solo `titolo`, una frase breve; `parole` (che cosa ha detto la CLI,
	 * l'errore del sistema) va nel registro, senza la chiave e il codice, e l'errore tiene l'id della riga.
	 */
	get errore(): ErroreCollega | null {
		return this.#errore;
	}
	set errore(e: ErroreCollega | null) {
		if (e && e.registro === undefined) {
			const comando = this.comando ? `${this.comando}\n` : '';
			e = {
				...e,
				registro: registraErrore(
					m.registro_area_collega(),
					m.transport_collega_errore_registro({
						nome: this.r?.presentation.productName ?? this.nome,
						titolo: e.titolo
					}),
					`${comando}${e.parole ?? ''}`,
					[this.chiave, this.codice]
				)
			};
		}
		this.#errore = e;
	}
	collegata = $state(false);
	/**
	 * L'accesso c'è e si sta controllando con quale account è stato fatto (P21, F23): finché la CLI non ha risposto Collega non dice
	 * «Collegata». `verificaLenta`: sono passati più di 5 secondi, e lo dice.
	 */
	verifica = $state(false);
	verificaLenta = $state(false);
	/** L'indirizzo dell'account appena collegato non torna (#373, F22, P20): Collega lo dice e offre di accedere di nuovo (o con un altro account). */
	doppione = $state<Doppione | null>(null);
	/** La persona ha confermato un indirizzo diverso da quello di prima (P20): le parole della fine lo dicono. */
	sostituito = $state<Extract<Doppione, { tipo: 'diverso' }> | null>(null);
	nonAncora = $state(false);
	#scadenza = 0;
	copiato = $state<'link' | 'comando' | null>(null);
	senzaTerminale = $state(false);
	senzaBrowser = $state(false);

	constructor(p: PropsCollega, agganci: AgganciCollega = {}) {
		this.#p = p;
		this.#agganci = agganci;
	}

	/** La finestra segue la CLI (e l'account, se è uno aggiunto) e basta: aperta con una CLI, chiusa con `null`. */
	segui = (c: CliId | null, account: string | null = null): void => {
		if (c) {
			if (c !== this.mostrata || account !== this.account || !this.aperta) {
				this.mostrata = c;
				this.account = account;
				const m = ricetta(c).login?.methods ?? [];
				this.segnato = m[0]?.id ?? null;
				this.scegliModo(m.length === 1 ? (m[0] ?? null) : null);
			}
			this.aperta = true;
		} else if (this.aperta) this.aperta = false;
	};

	#azzera(): void {
		this.#generazione++;
		if (this.#idLogin) void this.#p.motore.annulla(this.#idLogin).catch(() => {});
		this.#idLogin = null;
		this.link = null;
		this.paginaAperta = false;
		this.chiedeCodice = false;
		this.codice = '';
		this.codiceMandato = false;
		this.codiceVuoto = false;
		this.#codiceInAttesa = false;
		this.chiave = '';
		this.chiaveVuota = false;
		this.chiaveMandata = false;
		this.lavora = false;
		this.attesa = false;
		this.#righe = [];
		this.#errore = null;
		this.collegata = false;
		this.verifica = false;
		this.verificaLenta = false;
		this.#concludendo = false;
		this.doppione = null;
		this.sostituito = null;
		this.nonAncora = false;
		this.copiato = null;
		this.senzaTerminale = false;
		this.senzaBrowser = false;
	}

	/** «Continua» in «Come accedi» (o l'unico modo della CLI): si accede così. `null`: torna alla scelta. */
	scegliModo = (m: LoginMethod | null): void => {
		this.#azzera();
		this.modo = m;
		if (m) this.segnato = m.id;
		this.scelta = m?.key?.choices?.[0]?.id ?? null;
		if (m && (m.kind === 'link-code' || m.kind === 'link-wait')) void this.#avviaLink(m);
	};

	/** «Continua»: il modo segnato nell'elenco. */
	continua = (): void => {
		const m = this.modi.find((x) => x.id === this.segnato) ?? this.modi[0] ?? null;
		this.scegliModo(m);
	};

	/** «Un altro modo»: di nuovo «Come accedi», col modo di adesso segnato. */
	unAltroModo = (): void => {
		this.scegliModo(null);
	};

	#nonSonoRiuscito(passo: ChiavePasso, parole: string | null): ErroreCollega {
		return {
			passo,
			tipo: 'collega',
			titolo: m.transport_collega_non_riuscito({ nome: this.nome }),
			parole
		};
	}

	/**
	 * Perché il login è finito male, se la ricetta del modo lo sa dire (`failSigns`, lette sulle righe che la CLI ha scritto):
	 * un altro accesso della stessa CLI ha preso il suo posto, o il posto che le serve sul computer è occupato. `null`: non lo
	 * sappiamo, e vale la frase di sempre. Le parole della CLI restano nel registro (D23).
	 */
	#causaDelFallimento(): LoginFailCause | null {
		const segni = this.modo?.failSigns;
		if (!segni) return null;
		for (const causa of LOGIN_FAIL_CAUSES) {
			const elenco = segni[causa];
			if (elenco?.some((s) => this.#righe.some((r) => new RegExp(s, 'i').test(r)))) return causa;
		}
		return null;
	}

	/** Il login non è riuscito perché sullo stesso computer c'è già un altro accesso a questa AI: si dice perché e che cosa fare. */
	#altroAccesso(passo: ChiavePasso, causa: LoginFailCause, parole: string | null): ErroreCollega {
		const nome = this.nome;
		return {
			passo,
			tipo: 'altro-accesso',
			titolo:
				causa === 'replaced'
					? m.transport_collega_altro_accesso_titolo({ nome })
					: m.transport_collega_porta_occupata_titolo({ nome }),
			frase:
				causa === 'replaced'
					? m.transport_collega_altro_accesso_frase()
					: m.transport_collega_porta_occupata_frase(),
			parole
		};
	}

	// ── link-code e link-wait: il comando della CLI dà il link, poi aspetta il codice o il browser ──
	async #avviaLink(modoDiLogin: LoginMethod): Promise<void> {
		const g = ++this.#generazione;
		const c = this.mostrata;
		if (!c) return;
		this.#scadenza = Date.now() + (modoDiLogin.timeoutSeconds ?? ATTESA_MASSIMA) * 1000;
		try {
			this.#idLogin = await this.#p.motore.avvia(
				c,
				modoDiLogin.id,
				(e) => g === this.#generazione && this.#evento(e),
				this.account
			);
		} catch (e) {
			if (g === this.#generazione)
				this.errore = this.#nonSonoRiuscito(
					'accedi',
					m.transport_collega_comando_non_partito({ motivo: String(e) })
				);
		}
	}

	#evento(e: EventoLogin): void {
		if (e.kind === 'link') this.link = e.url;
		else if (e.kind === 'codeRequested') {
			this.chiedeCodice = true;
			if (this.#codiceInAttesa) void this.mandaCodice();
		} else if (e.kind === 'line') this.#righe.push(e.text);
		else if (e.kind === 'exit') {
			this.#idLogin = null;
			this.attesa = false;
			if (e.code === 0) void this.#verifica();
			else if (!this.collegata) {
				this.lavora = false;
				const scaduto = Date.now() >= this.#scadenza;
				const codice = this.modo?.kind === 'link-code' && this.codiceMandato;
				const uscita = { codice: e.code ?? '?' };
				const parole = `${
					scaduto ? m.transport_collega_scaduto_uscita(uscita) : m.transport_collega_uscita(uscita)
				}${ultimaRiga(this.#righe) ? `\n${ultimaRiga(this.#righe)}` : ''}`;
				const causa = this.#causaDelFallimento();
				this.errore = causa
					? this.#altroAccesso(this.paginaAperta ? 'controllo' : 'accedi', causa, parole)
					: codice && !scaduto
						? {
								passo: 'accedi',
								tipo: 'codice',
								titolo: m.transport_collega_codice_non_accettato(),
								parole
							}
						: this.#nonSonoRiuscito(this.paginaAperta ? 'controllo' : 'accedi', parole);
				if (!causa && codice && !scaduto) {
					// il codice di prima non vale più: si riparte dalla pagina d'accesso, col campo pronto
					this.codiceMandato = false;
					void this.#riavviaLinkPerIlCodice();
				}
			}
		}
	}

	/** Dopo un codice rifiutato la CLI è uscita: la si rilancia, così il codice nuovo trova chi lo aspetta. */
	async #riavviaLinkPerIlCodice(): Promise<void> {
		const m = this.modo;
		const c = this.mostrata;
		if (!m || !c) return;
		const g = this.#generazione;
		this.chiedeCodice = false;
		try {
			const id = await this.#p.motore.avvia(
				c,
				m.id,
				(e) => g === this.#generazione && this.#evento(e),
				this.account
			);
			if (g === this.#generazione) this.#idLogin = id;
		} catch {
			/* resta l'errore detto: «Riprova» rifà tutto */
		}
	}

	apriPagina = async (): Promise<void> => {
		const link = this.link;
		if (!link) return;
		// il passo va avanti subito: il browser può rispondere solo quando la persona ha finito (link e attesa)
		this.paginaApertaDaSe();
		try {
			await this.#p.motore.apriLink(link);
		} catch (e) {
			// nessun browser che risponde: il passo lo dice, e il link si copia e si apre altrove
			this.paginaAperta = false;
			this.attesa = false;
			this.senzaBrowser = true;
			this.errore = {
				passo: 'accedi',
				tipo: 'browser',
				titolo: m.transport_collega_browser_chiuso(),
				parole: m.transport_collega_browser_sistema({ motivo: String(e) })
			};
		}
	};

	/** «Ho aperto la pagina» (il browser non si è aperto, e la persona l'ha aperta da sé). */
	paginaApertaDaSe = (): void => {
		this.paginaAperta = true;
		this.senzaBrowser = false;
		if (this.#errore?.tipo === 'browser') this.#errore = null;
		if (this.modo?.kind === 'link-wait') {
			this.attesa = true;
			void this.#sorveglia(this.#generazione);
		}
		if (this.modo?.kind === 'link-code') queueMicrotask(() => this.#agganci.fuocoCodice?.());
	};

	/** Il codice incollato parte da solo: niente da premere dopo. */
	incollato = (): void => {
		if (this.codice.trim()) void this.mandaCodice();
	};

	/** «Collega», Invio nel campo, o il codice incollato. Il campo vuoto si dice vicino al campo. */
	mandaCodice = async (ev?: Event): Promise<void> => {
		ev?.preventDefault();
		const t = this.codice.trim();
		if (this.lavora || this.codiceMandato) return;
		if (!t) {
			this.codiceVuoto = true;
			queueMicrotask(() => this.#agganci.fuocoCodice?.());
			return;
		}
		this.codiceVuoto = false;
		if (this.#errore?.tipo === 'codice') this.#errore = null;
		this.paginaAperta = true;
		const id = this.#idLogin;
		if (!id || !this.chiedeCodice) {
			this.#codiceInAttesa = true;
			this.codiceMandato = true;
			return;
		}
		this.#codiceInAttesa = false;
		this.codiceMandato = true;
		this.lavora = true;
		try {
			await this.#p.motore.rispondi(id, t);
		} catch (e) {
			this.lavora = false;
			this.codiceMandato = false;
			this.errore = this.#nonSonoRiuscito(
				'accedi',
				m.transport_collega_codice_non_arrivato({ motivo: String(e) })
			);
		}
	};

	// ── la chiave ──
	salvaChiave = async (ev?: Event): Promise<void> => {
		ev?.preventDefault();
		const c = this.mostrata;
		const modo = this.modo;
		if (!c || !modo || this.lavora) return;
		const k = this.chiave.trim();
		if (!k) {
			this.chiaveVuota = true;
			queueMicrotask(() => this.#agganci.fuocoChiave?.());
			return;
		}
		this.chiaveVuota = false;
		const g = this.#generazione;
		this.lavora = true;
		this.chiaveMandata = true;
		this.#errore = null;
		try {
			await this.#p.motore.chiave(c, modo.id, k, this.scelta, this.account);
			if (g === this.#generazione) await this.#verifica();
		} catch (e) {
			if (g !== this.#generazione) return;
			this.lavora = false;
			this.chiaveMandata = false;
			this.errore = {
				passo: 'accedi',
				tipo: 'chiave',
				titolo: m.transport_collega_chiave_non_accettata(),
				parole: String(e)
			};
			queueMicrotask(() => this.#agganci.fuocoChiave?.());
		}
	};

	// ── il terminale ──
	comando = $derived.by(() =>
		this.modo && this.r ? [this.r.binary, ...(this.modo.args ?? [])].join(' ') : ''
	);

	apriTerminale = async (): Promise<void> => {
		const c = this.mostrata;
		const modo = this.modo;
		if (!c || !modo) return;
		const g = ++this.#generazione;
		this.#errore = null;
		this.senzaTerminale = false;
		try {
			await this.#p.motore.terminale(c, modo.id, this.account);
		} catch (e) {
			// nessun terminale trovato: la persona lo apre da sé, e intanto si ricontrolla lo stesso
			if (g === this.#generazione) {
				this.senzaTerminale = true;
				this.errore = {
					passo: 'accedi',
					tipo: 'terminale',
					titolo: m.transport_collega_terminale_chiuso(),
					parole: String(e)
				};
			}
		}
		if (g !== this.#generazione) return;
		this.attesa = true;
		this.#scadenza = Date.now() + ATTESA_MASSIMA * 1000;
		if (!this.senzaTerminale) this.paginaAperta = true;
		void this.#sorveglia(g);
	};

	/** «L'ho scritto» / «Copia il comando» senza terminale: si va al controllo (che già ricontrolla). */
	terminaleDaSe = (): void => {
		this.senzaTerminale = false;
		if (this.#errore?.tipo === 'terminale') this.#errore = null;
		this.paginaAperta = true;
	};

	/** Mentre la persona lavora altrove (browser, terminale), l'accesso si ricontrolla da solo, uno alla volta. */
	async #sorveglia(g: number): Promise<void> {
		if (!this.#scadenza || this.#scadenza < Date.now())
			this.#scadenza = Date.now() + ATTESA_MASSIMA * 1000;
		while (
			g === this.#generazione &&
			!this.collegata &&
			this.#errore?.passo !== 'controllo' &&
			Date.now() < this.#scadenza
		) {
			await new Promise((ok) => setTimeout(ok, OGNI));
			if (g !== this.#generazione || this.lavora || this.collegata) continue;
			const a = await this.#p.motore.accesso(this.mostrata!, this.account).catch(() => null);
			if (g !== this.#generazione) return;
			if (a?.ready) return this.#segnaCollegata();
		}
		if (g === this.#generazione && !this.collegata && !this.#errore) {
			this.attesa = false;
			this.errore = this.#nonSonoRiuscito(
				'controllo',
				m.transport_collega_tempo_finito_minuti({ minuti: Math.round(ATTESA_MASSIMA / 60) })
			);
		}
	}

	/** «Ho finito: ricontrolla». */
	ricontrolla = async (): Promise<void> => {
		const c = this.mostrata;
		if (!c || this.lavora) return;
		const g = this.#generazione;
		this.lavora = true;
		this.nonAncora = false;
		const a = await this.#p.motore
			.accesso(c, this.account)
			.catch((e) => ({ ready: false, detail: String(e) }));
		if (g !== this.#generazione) return;
		this.lavora = false;
		if (a.ready) this.#segnaCollegata();
		else {
			// la frase della CLI va nel registro (D23); la persona sente solo che non c'è ancora
			this.nonAncora = true;
			registra(
				m.registro_area_collega(),
				m.transport_collega_non_vedo_ancora({ nome: this.nome }),
				a.detail
			);
		}
	};

	// ── l'accesso c'è davvero? ──
	async #verifica(): Promise<void> {
		const c = this.mostrata;
		if (!c || this.collegata) return;
		const g = this.#generazione;
		this.lavora = true;
		const a = await this.#p.motore
			.accesso(c, this.account)
			.catch((e) => ({ ready: false, detail: String(e) }));
		if (g !== this.#generazione) return;
		this.lavora = false;
		if (a.ready) this.#segnaCollegata();
		else if (!this.collegata)
			this.errore = this.#nonSonoRiuscito(
				'controllo',
				`${m.transport_collega_cli_finita_senza_accesso()}${a.detail ? `\n${a.detail}` : ''}`
			);
	}

	#concludendo = false;
	/** Collega è finita: l'accesso c'è, e l'account è quello giusto. */
	#fine(): void {
		this.lavora = false;
		this.collegata = true;
		this.verifica = false;
		this.verificaLenta = false;
		registra(
			m.registro_area_collega(),
			this.account
				? m.transport_collega_accesso_ce_altro_account({
						nome: this.r?.presentation.productName ?? this.nome
					})
				: m.transport_collega_accesso_ce({ nome: this.r?.presentation.productName ?? this.nome }),
			`${this.comando}\n${m.transport_collega_esito_collegata({ modo: this.modo?.label.toLowerCase() ?? '' })}`
		);
	}
	#segnaCollegata(): void {
		if (this.collegata || this.#concludendo) return;
		this.attesa = false;
		const cli = this.mostrata;
		if (!cli) return;
		// una CLI senza account (Qwen, opencode…) non ha chi è da controllare: «Collegata» subito, e le sonde si aggiornano dopo
		if (!ricetta(cli).profiles) {
			this.#fine();
			void this.#p.oncollegata?.(cli, null);
			return;
		}
		// una CLI con account (#373, F22, P21): «Collegata» dice chi è (l'indirizzo, dove la CLI lo dice), e l'account può essere quello di un altro
		// o non quello di prima. Quindi prima si legge e si giudica, e finché la CLI non ha risposto non si dice «collegato» (F23): se ci mette
		// più del solito lo si dice. La CLI risponde al più in 20 secondi (`ATTESA_ACCOUNT`, `ATTESA_ACCESSO`)
		this.#concludendo = true;
		this.lavora = true;
		this.verifica = true;
		this.verificaLenta = false;
		const g = this.#generazione;
		const lenta = setTimeout(() => {
			if (g === this.#generazione && this.verifica) this.verificaLenta = true;
		}, ATTESA_VERIFICA_LENTA);
		void this.#concludi(cli, this.account, g).finally(() => clearTimeout(lenta));
	}

	/** Dopo l'accesso: si rilegge l'account, si giudica, e si dice «Collegata» o perché no (F22, F23). */
	async #concludi(cli: CliId, account: string | null, g: number): Promise<void> {
		await Promise.resolve(this.#p.oncollegata?.(cli, account)).catch(() => {});
		if (g !== this.#generazione || this.collegata) return;
		// l'indirizzo che la pagina d'accesso ha dato torna? (F22, P20, P21): è di un altro account, o non è quello che l'account aveva
		const doppio =
			(await Promise.resolve(this.#p.ondoppione?.(cli, account)).catch(() => null)) ?? null;
		if (g !== this.#generazione || this.collegata) return;
		this.#concludendo = false;
		this.verifica = false;
		this.verificaLenta = false;
		this.#risposta(cli, account, doppio);
	}

	/** Che cosa dice Collega, avuta la risposta: l'indirizzo non torna (F22), l'accesso non risulta più (F23), o «Collegata». */
	#risposta(cli: CliId, account: string | null, doppio: Doppione | null): void {
		if (doppio) {
			this.attesa = false;
			this.lavora = false;
			this.doppione = doppio;
			const w = paroleDoppione(doppio, this.r?.displayName ?? this.nome);
			this.errore = {
				passo: 'controllo',
				tipo: doppio.tipo,
				titolo: w.titolo,
				...(w.frase ? { frase: w.frase } : {}),
				parole: w.parole
			};
			return;
		}
		// la CLI aveva detto che l'accesso c'era e poi non lo conferma (o Reasonance non usa l'account per un'altra ragione): non è collegata
		if (this.#p.inuso && !this.#p.inuso(cli, account)) {
			this.attesa = false;
			this.lavora = false;
			this.errore = this.#nonSonoRiuscito(
				'controllo',
				account ? m.transport_collega_non_risulta_account() : m.transport_collega_non_risulta()
			);
			return;
		}
		this.#fine();
	}

	/**
	 * «Usa nuovo@altro.it» (F22, P20): la persona ha confermato l'indirizzo diverso da quello di prima. L'account lo ricorda e torna
	 * in uso, e Collega finisce con le parole di chi ha cambiato (`sostituito`). Se nel frattempo l'indirizzo è diventato di un altro
	 * account (P21) non si può: Collega lo dice come un doppione.
	 */
	usaQuesto = async (): Promise<void> => {
		const d = this.doppione;
		const cli = this.mostrata;
		const account = this.account;
		if (d?.tipo !== 'diverso' || !cli || this.lavora) return;
		const g = this.#generazione;
		this.lavora = true;
		const ok = await Promise.resolve(this.#p.onaccetta?.(cli, account)).catch(() => true);
		if (g !== this.#generazione) return;
		if (ok === false) {
			const doppio =
				(await Promise.resolve(this.#p.ondoppione?.(cli, account)).catch(() => null)) ?? null;
			if (g !== this.#generazione) return;
			this.doppione = null;
			this.#errore = null;
			this.#risposta(cli, account, doppio);
			return;
		}
		this.sostituito = d;
		this.doppione = null;
		this.#errore = null;
		this.#fine();
	};

	/** «Riprova»: lo stesso modo, da capo (il terminale si riapre). */
	riprova = (): void => {
		const m = this.modo;
		this.scegliModo(m);
		if (m?.kind === 'terminal') void this.apriTerminale();
	};

	copia = async (testo: string, cosa: 'link' | 'comando'): Promise<void> => {
		try {
			await navigator.clipboard.writeText(testo);
			this.copiato = cosa;
			setTimeout(() => this.copiato === cosa && (this.copiato = null), 1500);
		} catch {
			/* appunti non disponibili */
		}
	};

	/** La finestra si è chiusa: tutto da capo. */
	chiusa = (): void => {
		this.#azzera();
		this.modo = null;
		this.mostrata = null;
		this.account = null;
	};

	/** Il passo «Accedi» è fatto: la persona ha fatto la sua parte (pagina, codice, chiave, terminale). */
	accedutoFatto = $derived.by(() => {
		const m = this.modo;
		if (!m) return false;
		if (m.kind === 'link-code') return this.codiceMandato;
		if (m.kind === 'link-wait') return this.paginaAperta;
		if (m.kind === 'api-key') return this.chiaveMandata;
		return this.paginaAperta;
	});

	// ── i quattro passi, uguali per tutte le CLI: cambia solo quale è adesso ──
	passi = $derived.by<PassoCollega[]>(() => {
		if (!this.r) return [];
		const modo = this.modo;
		const fatta = this.collegata;
		const err = this.errore?.passo;
		const adesso: ChiavePasso = fatta
			? 'fine'
			: !modo
				? 'come'
				: err === 'accedi' || !this.accedutoFatto
					? 'accedi'
					: 'controllo';
		const ordine: ChiavePasso[] = ['come', 'accedi', 'controllo', 'fine'];
		const i = ordine.indexOf(adesso);
		return ordine.map((chiave, k) => ({
			chiave,
			titolo: NOMI_PASSI[chiave],
			stato:
				chiave === 'fine'
					? fatta
						? 'collegata'
						: 'dopo'
					: k < i
						? 'fatto'
						: k === i
							? err === chiave
								? 'errore'
								: 'ora'
							: 'dopo'
		}));
	});

	/** Il passo di adesso (anche fermo su un errore), per il fuoco e per l'annuncio. */
	adesso = $derived(this.passi.find((p) => p.stato === 'ora' || p.stato === 'errore') ?? null);
}
