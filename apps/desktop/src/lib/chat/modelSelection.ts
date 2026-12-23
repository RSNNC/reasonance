/**
 * Selezione del modello di una chat (ridisegno 2026-07-03, #350 il 04/11/2026).
 *
 * Due canali ("come parla Reasonance", checkbox multi-select nelle Impostazioni):
 * l'ABBONAMENTO (CLI, alias opus/sonnet/haiku/automatico) e le CHIAVI API dei
 * provider (modelli ABILITATI per ciascuna chiave). Il menu a tendina in chat
 * aggrega tutte le voci abilitate, etichettate in modo NON ambiguo.
 *
 * Dopo il primo messaggio il **modello** si cambia fra quelli della stessa AI quando si vuole, come nelle CLI (#350); e dal
 * #345 anche l'**AI** (o l'account) si cambia nella stessa chat: la conversazione continua con una sessione per ogni AI
 * (`sessioniAi.ts`) e l'AI nuova riceve la chat fin qui (`passaggio.ts`).
 */
import type { ApiProviderId, ProviderModelInfo } from '../preferences.svelte';
import { API_PROVIDER_LABELS } from '../preferences.svelte';
import {
	ALTRE_CLI,
	chiaveModelli,
	perOgniAltraCli,
	type AltraCli,
	type CliId as CliTutte
} from '../transport/cli';
import { RICETTE, ricetta, ritirata } from '../transport/recipes';
import { m } from '../paraglide/messages.js';

/** CLI agentiche locali AGGIUNTIVE (#209; claude resta il canale `subscription` storico). Le dicono le ricette. */
export type CliId = AltraCli;

/**
 * La scelta fissata su una chat. `profile` (#373) è l'account aggiunto con cui lavora la chat, per le AI che ne hanno più
 * d'uno; senza, l'account che la CLI ha già sul computer: le chat di prima restano com'erano.
 */
export type ModelSelection =
	| { channel: 'subscription'; model: string; profile?: string } // abbonamento CLI (model = alias della CLI, 'default' = automatico)
	| { channel: 'api'; provider: ApiProviderId; modelId: string }
	| { channel: 'cli'; cli: CliId; model: string; profile?: string }; // altra CLI locale ('default' = automatico)

/** Un account aggiunto ha un id come `p-0123abcd` (`profili.rs`, `id_valido`): sta nel nome di una cartella, mai altro. */
const ID_ACCOUNT = /^p-[0-9a-f]{8}$/;

/** Una voce del menu a tendina in chat. */
export interface ModelOption {
	/** id serializzato stabile (valore del <select>). */
	readonly id: string;
	/** etichetta mostrata: "Claude — Opus", "Groq — llama-3.3-70b"… */
	readonly label: string;
	readonly selection: ModelSelection;
	/** L'AI c'è ma non ha l'accesso (#351): si mostra e si sceglie a mano, mai da sola. */
	readonly daCollegare?: true;
	/** L'AI c'è ma è troppo vecchia per la sua ricetta (#378): si mostra, non si sceglie, e dice come si aggiorna. */
	readonly daAggiornare?: true;
}

/**
 * Un canale nel menu: `true` pronto, `'da-collegare'` presente senza accesso, `false`/assente = non c'è
 * (o è spento nelle Impostazioni).
 */
export type Presenza = boolean | 'da-collegare' | 'da-aggiornare';

/** Alias dell'abbonamento quando la CLI non ha detto i suoi (sonda non ancora tornata, browser-dev, CLI vecchia): i tre che
 *  Claude Code accetta da sempre. Con l'elenco della CLI (#350) il menu usa quello. */
const CLAUDE = ricetta('claude');
const SUBSCRIPTION_MODELS: readonly { model: string; label: string }[] = CLAUDE.models.map((m) => ({
	model: m.id,
	label: m.label
}));

const SUBSCRIPTION_LABEL = CLAUDE.presentation.menuLabel;

/** Voci delle CLI aggiuntive quando non hanno detto i loro modelli: quelle della ricetta (per tutte, oggi, solo
 *  Automatico: decide la CLI). Codex e opencode dicono i loro (`cli_models`, #350); Antigravity (per ora) e Qwen non
 *  hanno un elenco. */
const CLI_MODELS = perOgniAltraCli((c) =>
	ricetta(c).models.map((m) => ({ model: m.id, label: m.label }))
);

export const CLI_LABELS = perOgniAltraCli((c) => ricetta(c).presentation.menuLabel);

/**
 * Nomi BREVI, per parlare all'interlocutore (#271). Le etichette del menu qui sopra sono lunghe
 * apposta — servono a distinguere gli account («Antigravity (account Google)») — ma dentro una frase
 * come «Scrivi a …» sarebbero un impiccio.
 */
const NOMI_BREVI = perOgniAltraCli((c) => ricetta(c).displayName);

/** «Scrivi a» davanti al nome, con la d eufonica davanti alla stessa vocale: «Scrivi a Codex…», «Scrivi ad Antigravity…». */
function scriviA(nome: string): string {
	return /^[aA]/.test(nome)
		? m.chat_modello_scrivi_ad({ nome })
		: m.chat_modello_scrivi_a({ nome });
}

/** Il nome breve di una CLI, anche di una ritirata (le chat salvate con Gemini, #359). */
function nomeBreve(cli: CliId): string {
	return (NOMI_BREVI as Partial<Record<string, string>>)[cli] ?? ritirata(cli)?.nome ?? cli;
}

/**
 * Il testo del composer: a CHI sto scrivendo (#271). Era cablato su «Scrivi a Claude…» anche in
 * una chat con Codex o Antigravity — e il nome giusto era lì accanto, nel selettore del modello.
 *
 * Per i provider API resta generico di proposito: lì l'interlocutore è un modello, e il nome che
 * conosciamo è quello del FORNITORE — «Scrivi a Groq…» direbbe la cosa sbagliata.
 */
export function placeholderComposer(sel: ModelSelection | null | undefined): string {
	if (sel?.channel === 'subscription') return m.chat_modello_scrivi_a({ nome: CLAUDE.displayName });
	if (sel?.channel === 'cli') return scriviA(nomeBreve(sel.cli));
	return m.chat_modello_scrivi_generico();
}

/**
 * A CHI si sta parlando, per le frasi dell'interfaccia — comprese quelle che **legge solo lo screen
 * reader**.
 *
 * Serve perché il testo accessibile era rimasto indietro rispetto a quello visivo: il placeholder qui
 * sopra seguiva già il canale, ma l'etichetta `sr-only` del composer, il nome di chi parla e
 * l'`aria-label` della conversazione dicevano «Claude» anche in una chat con Codex. Chi vede leggeva il
 * nome giusto, chi ascolta no — cioè la versione accessibile era quella sbagliata.
 *
 * Per i provider API resta generico, per la stessa ragione di `placeholderComposer`: lì l'interlocutore
 * è un modello e il nome che conosciamo è quello del fornitore, che direbbe la cosa sbagliata.
 */
export function nomeInterlocutore(sel: ModelSelection | null | undefined): string {
	if (sel?.channel === 'subscription') return CLAUDE.displayName;
	if (sel?.channel === 'cli') return nomeBreve(sel.cli);
	return m.chat_modello_assistente();
}

/** `true` quando l'interlocutore non ha un nome (provider API, nessuna scelta): «l'assistente». */
export function interlocutoreSenzaNome(sel: ModelSelection | null | undefined): boolean {
	return sel?.channel !== 'subscription' && sel?.channel !== 'cli';
}

/**
 * Come sopra, ma già declinato al genitivo: «Ragionamento **di Claude**» / «**dell'assistente**».
 *
 * Esiste perché in italiano la preposizione cambia con l'articolo, e concatenare `di ` + nome
 * produrrebbe «di l'assistente». Meglio una funzione che una frase sbagliata letta ad alta voce.
 */
export function diInterlocutore(sel: ModelSelection | null | undefined): string {
	if (interlocutoreSenzaNome(sel)) return m.chat_modello_dell_assistente();
	return m.chat_modello_di_nome({ nome: nomeInterlocutore(sel) });
}

/** La CLI di una scelta (#200): `subscription` è Claude (nome storico), `cli` la sua; le chiavi API non ne hanno. */
export function cliDellaScelta(sel: ModelSelection | null | undefined): CliTutte | null {
	if (!sel) return null;
	if (sel.channel === 'subscription') return 'claude';
	// una CLI ritirata non si collega più: niente «Collega Gemini» nelle risposte vecchie (#359)
	if (sel.channel === 'cli') return ritirata(sel.cli) ? null : sel.cli;
	return null;
}

/**
 * La chiave dell'AI di una scelta, quella con cui la chat ricorda la sessione di ogni AI (#345): `sub` (Claude), `cli:codex`,
 * `api:openrouter`; con un account aggiunto (#373) l'id sta dopo una chiocciola, `sub@p-0123abcd`. Non dipende dal modello: due
 * modelli della stessa AI hanno la stessa chiave, due account della stessa AI no (la conversazione vive nella cartella
 * dell'account). È la stessa di `identita(sel).chiave`, che la prende da qui.
 */
export function chiaveAi(sel: ModelSelection | null | undefined): string {
	if (!sel || sel.channel === 'subscription') return sel?.profile ? `sub@${sel.profile}` : 'sub';
	if (sel.channel === 'cli')
		return sel.profile ? `cli:${sel.cli}@${sel.profile}` : `cli:${sel.cli}`;
	return `api:${sel.provider}`;
}

/**
 * La stessa AI, cioè lo stesso posto dove vive la conversazione: lo stesso canale e la stessa CLI o lo stesso provider (#350),
 * e lo stesso account (#373). Fra due scelte della stessa AI il modello si cambia restando nella sessione; per un'altra AI
 * (o un altro account) la chat continua lo stesso, con un'altra sessione e la chat fin qui (#345).
 */
export function stessaAi(a: ModelSelection, b: ModelSelection): boolean {
	// la stessa AI e lo stesso account (#373): la conversazione vive nella cartella dell'account, e per un altro account
	// serve una chat nuova, come per un'altra AI
	if (a.channel === 'subscription')
		return b.channel === 'subscription' && (a.profile ?? '') === (b.profile ?? '');
	if (a.channel === 'cli')
		return b.channel === 'cli' && a.cli === b.cli && (a.profile ?? '') === (b.profile ?? '');
	return b.channel === 'api' && a.provider === b.provider;
}

/** L'account aggiunto di una scelta (#373); `undefined` per quello di sempre e per le chiavi API. */
export function accountDellaScelta(sel: ModelSelection | null | undefined): string | undefined {
	return sel && sel.channel !== 'api' ? sel.profile : undefined;
}

/** Come si chiama la scelta dentro la sua AI: «Opus», «Automatico», «gpt-5». */
export function nomeDellaScelta(sel: ModelSelection): string {
	if (sel.channel === 'subscription')
		return SUBSCRIPTION_MODELS.find((m) => m.model === sel.model)?.label ?? sel.model;
	if (sel.channel === 'cli')
		return sel.model === 'default' ? m.chat_modello_automatico() : sel.model;
	return sel.modelId;
}

/**
 * Il turno al trasporto: quale canale e **sempre** quale modello (#350). Prima il modello andava solo al primo
 * turno, e una chat di Claude ripresa dopo il riavvio dell'app ripartiva col modello predefinito invece del suo.
 * `'default'` = Automatico: il lato Rust non passa nessun flag.
 */
export function instradamento(sel: ModelSelection | null | undefined): {
	channel?: 'subscription' | 'api' | 'cli';
	provider?: string;
	cli?: string;
	model?: string;
	profile?: string;
	/** il livello di ragionamento (#417): lo aggiunge il turno, dalla scelta della chat */
	effort?: string;
} {
	if (sel?.channel === 'api') return { channel: 'api', provider: sel.provider, model: sel.modelId };
	// l'account della chat (#373) va al trasporto a ogni turno, come il modello: la conversazione vive nel suo account
	if (sel?.channel === 'cli')
		return {
			channel: 'cli',
			cli: sel.cli,
			model: sel.model,
			...(sel.profile ? { profile: sel.profile } : {})
		};
	if (sel?.channel === 'subscription')
		return {
			channel: 'subscription',
			model: sel.model,
			...(sel.profile ? { profile: sel.profile } : {})
		};
	return {};
}

/** Le AI del computer che leggono le immagini, in una frase: «Claude, Antigravity, Qwen, Codex o Qoder» (dalle ricette). */
export function chiLeggeLeImmagini(): string {
	const nomi = RICETTE.filter((r) => r.media.images !== 'none').map((r) => r.displayName);
	return nomi.length > 1
		? m.chat_modello_elenco_o({ elenco: nomi.slice(0, -1).join(', '), ultimo: nomi.at(-1) ?? '' })
		: (nomi[0] ?? '');
}

/**
 * La scelta di una CLI, serializzata: Claude ha il canale storico `sub`, le altre `cli:<id>`. Con `account` (#373) l'id
 * dell'account aggiunto sta dopo una chiocciola: `sub@p-0123abcd:default`.
 */
export function sceltaDellaCli(
	cli: AltraCli | 'claude',
	model = 'default',
	account?: string | null
): string {
	const a = account ? `@${account}` : '';
	return cli === 'claude' ? `sub${a}:${model}` : `cli:${cli}${a}:${model}`;
}

/** Serializza una selezione nel valore del <select> (stabile, parsabile). Senza account è come è sempre stato. */
export function serializeSelection(sel: ModelSelection): string {
	if (sel.channel === 'subscription') return sceltaDellaCli('claude', sel.model, sel.profile);
	if (sel.channel === 'cli') return sceltaDellaCli(sel.cli, sel.model, sel.profile);
	return `api:${sel.provider}:${sel.modelId}`;
}

/** Inverso di `serializeSelection`; `null` se la stringa non è valida (anche un account che non ha la forma di un id). */
export function parseSelection(id: string): ModelSelection | null {
	if (id.startsWith('sub')) {
		const m = /^sub(?:@([^:]*))?:([\s\S]*)$/.exec(id);
		if (!m) return null;
		const [, account, model = ''] = m;
		if (account !== undefined && !ID_ACCOUNT.test(account)) return null;
		return { channel: 'subscription', model, ...(account ? { profile: account } : {}) };
	}
	if (id.startsWith('cli:')) {
		const rest = id.slice(4);
		const sep = rest.indexOf(':');
		if (sep <= 0) return null;
		const [cli = '', account] = rest.slice(0, sep).split('@');
		if (!cli || (account !== undefined && !ID_ACCOUNT.test(account))) return null;
		return {
			channel: 'cli',
			cli: cli as CliId,
			model: rest.slice(sep + 1),
			...(account ? { profile: account } : {})
		};
	}
	if (id.startsWith('api:')) {
		const rest = id.slice(4);
		const sep = rest.indexOf(':');
		if (sep <= 0) return null;
		// il modelId può contenere ':' (es. openrouter free-suffix) → split solo sul primo.
		return {
			channel: 'api',
			provider: rest.slice(0, sep) as ApiProviderId,
			modelId: rest.slice(sep + 1)
		};
	}
	return null;
}

/**
 * Costruisce le opzioni del menu in chat dai canali attivi:
 *  - `subscription`: se true, le 4 voci alias dell'abbonamento;
 *  - `enabledModels`: per ogni provider, i modelli ABILITATI (id) da mostrare;
 *  - `modelInfo`: mappa provider→(id→displayName) per le etichette leggibili.
 */
export function buildModelOptions(args: {
	subscription: Presenza;
	enabledModels: Partial<Record<ApiProviderId, readonly string[]>>;
	modelInfo: Partial<Record<ApiProviderId, readonly ProviderModelInfo[]>>;
	/** CLI aggiuntive attive (#209): rilevate sul sistema E abilitate nelle Impostazioni. */
	clis?: Partial<Record<CliId, Presenza>>;
	/**
	 * Provider API con una chiave REALMENTE presente nel backend. Se fornito, un provider
	 * compare SOLO quando `keyedProviders[provider] === true`: evita il «provider fantasma»
	 * (modelli rimasti in `enabledModels` ma chiave assente). Se omesso, nessun filtro
	 * (retro-compatibile con i test unitari che passano solo `enabledModels`).
	 */
	keyedProviders?: Partial<Record<ApiProviderId, boolean>>;
	/**
	 * I modelli che ogni CLI ha detto di avere (#350, `cli_models`): se ci sono, il menu usa quelli. Quelli di un account
	 * aggiunto (#373) hanno la chiave `<cli>@<account>`: dipendono dal suo abbonamento.
	 */
	modelli?: Partial<Record<string, readonly { id: string; nome: string; automatico?: boolean }[]>>;
	/**
	 * Gli account di una AI che ne ha più d'uno (#373): `id` `null` è quello che la CLI ha già sul computer. Per ognuno il
	 * menu ha le sue voci, ciascuna con l'account nella scelta e nel nome. Senza (o con un account solo) la AI è come
	 * sempre: nessun account nella scelta.
	 */
	conti?: Partial<
		Record<CliTutte, readonly { id: string | null; nome: string; presenza: Presenza }[]>
	>;
}): ModelOption[] {
	const out: ModelOption[] = [];
	const segno = (p: Presenza) =>
		p === 'da-collegare'
			? { daCollegare: true as const }
			: p === 'da-aggiornare'
				? { daAggiornare: true as const }
				: {};
	// Automatico per primo, poi i modelli che la CLI ha detto; senza elenco, quelli di sempre
	const dallaCli = (
		cli: CliId | 'claude',
		diSempre: readonly { model: string; label: string }[],
		account?: string | null
	): readonly { model: string; label: string }[] => {
		// i modelli di un account sono i suoi; finché non li ha detti valgono quelli della CLI
		const tutti = (account && args.modelli?.[chiaveModelli(cli, account)]) || args.modelli?.[cli];
		// la voce di Automatico della CLI (Claude `default`, #417) porta solo i livelli: Automatico lo aggiunge il menu
		const detti = tutti?.filter((x) => !x.automatico);
		if (!detti?.length) return diSempre;
		return [
			{ model: 'default', label: m.chat_modello_automatico() },
			...detti.map((m) => ({ model: m.id, label: m.nome }))
		];
	};
	// Una AI con più account ha le sue voci per ognuno (#373); con uno solo, o senza, quelle di sempre.
	const perConto = (
		cli: CliTutte,
		presenza: Presenza
	): readonly { id: string | null; nome: string | null; presenza: Presenza }[] => {
		const conti = args.conti?.[cli];
		if (!presenza && !conti?.some((c) => c.presenza)) return [];
		if (!conti || conti.length < 2) return [{ id: null, nome: null, presenza }];
		return conti.filter((c) => c.presenza);
	};
	if (args.subscription || args.conti?.claude?.some((c) => c.presenza)) {
		for (const conto of perConto('claude', args.subscription)) {
			for (const { model, label } of dallaCli('claude', SUBSCRIPTION_MODELS, conto.id)) {
				const sel: ModelSelection = {
					channel: 'subscription',
					model,
					...(conto.id ? { profile: conto.id } : {})
				};
				out.push({
					id: serializeSelection(sel),
					label: `${SUBSCRIPTION_LABEL}${conto.nome ? ` · ${conto.nome}` : ''} — ${label}`,
					selection: sel,
					...segno(conto.presenza)
				});
			}
		}
	}
	for (const cli of ALTRE_CLI) {
		for (const conto of perConto(cli, args.clis?.[cli] ?? false)) {
			for (const { model, label } of dallaCli(cli, CLI_MODELS[cli], conto.id)) {
				const sel: ModelSelection = {
					channel: 'cli',
					cli,
					model,
					...(conto.id ? { profile: conto.id } : {})
				};
				out.push({
					id: serializeSelection(sel),
					label: `${CLI_LABELS[cli]}${conto.nome ? ` · ${conto.nome}` : ''} — ${label}`,
					selection: sel,
					...segno(conto.presenza)
				});
			}
		}
	}
	for (const provider of Object.keys(args.enabledModels) as ApiProviderId[]) {
		// Gate chiave (evita il provider fantasma): se il chiamante fornisce `keyedProviders`,
		// mostra il provider solo se ha una chiave confermata nel backend.
		if (args.keyedProviders && args.keyedProviders[provider] !== true) continue;
		const ids = args.enabledModels[provider] ?? [];
		const info = args.modelInfo[provider] ?? [];
		const displayOf = (id: string) => info.find((m) => m.id === id)?.displayName ?? id;
		for (const modelId of ids) {
			const sel: ModelSelection = { channel: 'api', provider, modelId };
			out.push({
				id: serializeSelection(sel),
				label: `${API_PROVIDER_LABELS[provider]} — ${displayOf(modelId)}`,
				selection: sel
			});
		}
	}
	return out;
}

/** La selezione di default quando una chat nuova parte senza scelta esplicita: la prima pronta. */
export function defaultSelection(options: ModelOption[]): ModelSelection | null {
	return options.find((o) => !o.daCollegare && !o.daAggiornare)?.selection ?? null;
}
