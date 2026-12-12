/**
 * Le sei ricette BUILT-IN delle CLI (#296, fase F1): la fonte unica di tutto ciò che Reasonance sa di ciascuna CLI —
 * come si presenta, come si lancia, come si legge il suo flusso, come si controlla l'accesso, i modelli e come si
 * cambiano. Al posto delle liste tenute a mano in una dozzina di file (la classe di difetti di #298: Qoder nel menu ma
 * senza trasporto).
 *
 * Gli stessi JSON li include il lato Rust (`recipe.rs`): un solo posto in cui una CLI esiste, due consumatori. Hanno la
 * forma di un add-on (`@reasonance/addon-contract`, transport-spec.ts) e passano dallo stesso cancello: con la F2
 * arriveranno da fuori, una repo per CLI (`RSNNC/addon-<nome>-cli`).
 *
 * L'ORDINE è quello storico del menu e della sonda: claude, antigravity (al posto di gemini, #359), qwen, codex,
 * opencode, qoder.
 */
import type { CliId, Tint, TransportRecipe } from '@reasonance/addon-contract';
import claude from './claude.json';
import antigravity from './antigravity.json';
import qwen from './qwen.json';
import codex from './codex.json';
import opencode from './opencode.json';
import qoder from './qoder.json';
import { m } from '../../paraglide/messages.js';

/** Un pezzo di una frase della ricetta: testo, o un comando da dare così com'è. */
type Parte = string | { readonly code: string };
type Dire = (inputs?: Record<string, string>) => string;

/** Il messaggio con questa chiave, se esiste: i testi delle ricette si traducono chiave per chiave. */
const messaggio = (chiave: string): Dire | undefined =>
	(m as unknown as Record<string, Dire | undefined>)[chiave];

const sanifica = (id: string) => id.replace(/[^a-z0-9]+/gi, '_').toLowerCase();

/** Un testo semplice di una ricetta, nella lingua attiva (se manca la voce, resta quello della ricetta). */
const parola = (chiave: string, deRicetta: string): string => messaggio(chiave)?.() ?? deRicetta;

/**
 * Una frase con dei comandi dentro («`claude` e fai l'accesso con il tuo abbonamento.»): il messaggio ha un segnaposto per
 * ogni comando (`{comando1}`, `{comando2}`…), così in ogni lingua i comandi stanno dove vanno. Il testo si taglia lì e i
 * comandi tornano al loro posto, come nella ricetta.
 */
function frase(chiave: string, parti: readonly Parte[]): readonly Parte[] {
	const dire = messaggio(chiave);
	if (!dire) return parti;
	const comandi = parti.filter((p): p is { readonly code: string } => typeof p !== 'string');
	const segni = Object.fromEntries(comandi.map((_, i) => [`comando${i + 1}`, `\uE000${i}\uE000`]));
	return dire(segni)
		.split(/\uE000(\d+)\uE000/)
		.flatMap((pezzo, i): Parte[] =>
			i % 2 === 1 ? [comandi[Number(pezzo)]!] : pezzo ? [pezzo] : []
		);
}

/**
 * La frase di «Collega» di una CLI, intera: «Apri un terminale, scrivi `claude` e fai l'accesso…». La ricetta dice solo
 * ciò che viene dopo «scrivi» (il contratto, `presentation.connect`); ma in un'altra lingua il verbo e i comandi non
 * stanno nello stesso ordine, quindi per le sei ricette dell'app il messaggio è la frase intera, con i comandi come
 * parametri. Una ricetta che non ha il suo messaggio (nuova, o venuta da fuori) parla con le sue parole dopo
 * l'inizio della frase.
 */
function fraseDiCollega(chiave: string, parti: readonly Parte[]): readonly Parte[] {
	if (messaggio(chiave)) return frase(chiave, parti);
	const inizio = `${m.app_apri_un_terminale_scrivi()} `;
	const [primo, ...resto] = parti;
	return typeof primo === 'string' ? [inizio + primo, ...resto] : [inizio, ...parti];
}

/**
 * La ricetta con le parole nella lingua attiva. I testi che la persona legge (come si presenta la CLI, i modi di
 * accedere e i loro suggerimenti) sono nel JSON in italiano; per le sei ricette che stanno nell'app li dicono i messaggi
 * `transport_ricetta_<cli>_…`, con ripiego sul testo della ricetta (una ricetta nuova, o venuta da fuori, parla con le
 * sue parole). `tests/ricette-localizzate.test.ts` prova che in italiano la ricetta resta identica al suo JSON.
 */
export function localizzaRicetta(r: TransportRecipe): TransportRecipe {
	const k = `transport_ricetta_${r.cliId}`;
	const p = r.presentation;
	return {
		...r,
		presentation: {
			...p,
			menuLabel: parola(`${k}_menu`, p.menuLabel),
			connectedVia: parola(`${k}_come`, p.connectedVia),
			settingsLine: parola(`${k}_impostazioni`, p.settingsLine),
			// la frase intera «Apri un terminale, scrivi …» (`fraseDiCollega`), non solo i pezzi dopo «scrivi»
			connect: fraseDiCollega(`${k}_collega`, p.connect)
		},
		// «Automatico» è la stessa parola per tutte le CLI
		models: r.models.map((mo) =>
			mo.id === 'default' ? { ...mo, label: m.chat_modello_automatico() } : mo
		),
		...(r.login
			? {
					login: {
						...r.login,
						methods: r.login.methods.map((mt) => {
							const km = `${k}_accesso_${sanifica(mt.id)}`;
							return {
								...mt,
								label: parola(`${km}_etichetta`, mt.label),
								...(mt.hint ? { hint: frase(`${km}_suggerimento`, mt.hint) } : {}),
								...(mt.key?.choices
									? {
											key: {
												...mt.key,
												choices: mt.key.choices.map((c) => ({
													...c,
													label: parola(`${km}_scelta_${sanifica(c.id)}`, c.label)
												}))
											}
										}
									: {})
							};
						})
					}
				}
			: {})
	};
}

/** Le sei ricette come stanno nel JSON, in italiano. */
const IN_ITALIANO = [
	claude,
	antigravity,
	qwen,
	codex,
	opencode,
	qoder
] as unknown as readonly TransportRecipe[];

export const RICETTE: readonly TransportRecipe[] = IN_ITALIANO.map(localizzaRicetta);

/**
 * Che specie di accesso ha una CLI, come valore stabile: l'abbonamento («abbonamento»), un account («account ChatGPT»),
 * o altro («Qwen Code», «sul computer»). Lo dice il JSON in italiano, mai la frase tradotta: chi compone una frase
 * diversa a seconda della specie («pronta · il tuo abbonamento» / «pronta · Qwen Code») chiede qui, non guarda le
 * parole di `presentation.connectedVia`.
 */
export type TipoDiAccesso = 'abbonamento' | 'account' | 'altro';
const TIPO_DI_ACCESSO: ReadonlyMap<string, TipoDiAccesso> = new Map(
	IN_ITALIANO.map((r) => [
		r.cliId,
		(/^(abbonamento|account)\b/.exec(r.presentation.connectedVia)?.[1] as
			TipoDiAccesso | undefined) ?? 'altro'
	])
);
export function tipoDiAccesso(cli: string): TipoDiAccesso {
	return TIPO_DI_ACCESSO.get(cli) ?? 'altro';
}

const PER_ID: ReadonlyMap<string, TransportRecipe> = new Map(RICETTE.map((r) => [r.cliId, r]));

/** La ricetta di una CLI. Le sei coprono tutto `CliId`: un buco qui è un errore di programmazione. */
export function ricetta(cli: CliId): TransportRecipe {
	const r = PER_ID.get(cli);
	if (r === undefined) throw new Error(`ricetta mancante per "${cli}"`);
	return r;
}

/**
 * Una CLI che Reasonance non pilota più. Le chat salvate con lei restano da leggere: si presentano col suo nome e, al
 * posto del campo per scrivere, dicono perché non si può continuare e con chi farlo (in una chat nuova).
 */
export interface CliRitirata {
	/** Il nome nelle risposte vecchie: «Gemini». */
	readonly nome: string;
	readonly iniziale: string;
	readonly tinta: Tint;
	/** Come era collegata, nella voce dei dati. */
	readonly come: string;
	/** Perché non si può più continuare con lei, in una riga. */
	readonly perche: string;
	/** Con chi si continua. */
	readonly successore: CliId;
}

/**
 * Le CLI ritirate, per id (lo stesso elenco di `RETIRED_CLI_IDS` del contratto). Gemini CLI: dal 18/06/2026 Google
 * serve gli abbonamenti personali solo con Antigravity CLI; tolta il 05/11/2026 (#359).
 */
export const CLI_RITIRATE: Readonly<Record<string, CliRitirata>> = {
	gemini: {
		nome: 'Gemini',
		iniziale: 'G',
		tinta: 'cielo',
		come: 'Google',
		get perche() {
			return m.transport_ritirata_gemini();
		},
		successore: 'antigravity'
	}
};

/** La CLI ritirata con questo id, se lo è. */
export function ritirata(cli: string): CliRitirata | undefined {
	return Object.hasOwn(CLI_RITIRATE, cli) ? CLI_RITIRATE[cli] : undefined;
}
