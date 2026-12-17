/**
 * Preferenze dell'app (singleton reattivo con rune, persistito in localStorage).
 *
 * Modello AI (ridisegno 2026-07-03):
 *  - `channels`: solo il canale ABBONAMENTO (CLI) è un flag; le chiavi API non hanno
 *    un booleano dedicato (un provider è attivo se ha ≥1 modello abilitato);
 *  - `providerModels`: per ogni provider API, i modelli DISPONIBILI con la chiave
 *    salvata (cache non-segreta dalla lista del provider);
 *  - `enabledModels`: per ogni provider, i modelli ABILITATI (scelta multipla nelle
 *    Impostazioni) → sono quelli che compaiono nel menu a tendina in chat, e insieme
 *    determinano se quel canale API è attivo.
 * La SCELTA del modello per una chat vive sulla chat (chatStore), non qui: è fissa
 * per tutta la chat. Vedi `chat/modelSelection.ts`.
 *
 * Restano qui le preferenze di accessibilità/aspetto (verbosity, fontSize, pannello).
 */
import type { Verbosity } from './chat/types';
import { ALTRE_CLI, type AltraCli } from './transport/cli';
import { m } from './paraglide/messages.js';
import { larghezzaRicordata } from './lavoro/colonne';

/** Le misure del testo: fino al 200% (decisione del proprietario, `docs/cosa-fa-reasonance.md`; #383). */
export type FontSize = 'small' | 'normal' | 'medium' | 'large' | 'xlarge' | 'xxlarge' | 'double';
/** Modello dell'abbonamento (alias CLI). `default` = automatico (nessun --model). */
export type ModelChoice = 'default' | 'opus' | 'sonnet' | 'haiku';
/** Provider del trasporto API-diretta (identificatori stabili, condivisi col Rust). */
export type ApiProviderId =
	| 'anthropic'
	| 'openai'
	| 'google'
	| 'cerebras'
	| 'groq'
	| 'openrouter'
	| 'moonshot'
	| 'qwen'
	| 'zhipu'
	| 'lumo'
	| 'custom';
/** Un modello disponibile per una chiave (dalla lista del provider). */
export interface ProviderModelInfo {
	id: string;
	displayName: string;
}
/** Schede del pannello di lavoro (colonna destra stile Caffeine). */
export type PanelTab = 'preview' | 'activity' | 'code';
/** Modalità di dettatura (voice-spec §6): Trascrizione (rivedi→invii tu) o Conversazione
 *  (eyes-free: fine-parlato sul silenzio → invio automatico → risposta letta). */
export type DictationMode = 'transcribe' | 'conversation';

const LS_VERBOSITY = 'reasonance-sr-verbosity';
const LS_FONT = 'reasonance-font-size';
const LS_SOUND = 'reasonance-sound';
const LS_NOTIFICATIONS = 'reasonance-notifications';
const LS_READ_ALOUD = 'reasonance-read-aloud';
const LS_DICTATION_MODE = 'reasonance-dictation-mode';
const LS_CHANNELS = 'reasonance-channels';
const LS_ENABLED_MODELS = 'reasonance-enabled-models';
const LS_PROVIDER_MODELS = 'reasonance-provider-models-v2';
const LS_PANEL_TAB = 'reasonance-panel-tab';
const LS_PANEL_OPEN = 'reasonance-panel-open';
/** #418: quanto è larga la chat (in rem, come nel design system) e se il risultato è nascosto; le stesse chiavi dello script di `app.html`, che le legge prima del primo disegno. */
const LS_COLONNA = 'reasonance-colonna';
const LS_RISULTATO = 'reasonance-risultato';
const LS_AGGIORNAMENTI_AUTOMATICI = 'reasonance-aggiornamenti-automatici';
/** Reasonance coautore dei commit che le AI fanno (10/12/2026): acceso di serie, si spegne dalle Impostazioni. */
const LS_COAUTORE = 'reasonance-coautore';
const LS_ULTIMA_AI = 'reasonance-ultima-ai';
const LS_ULTIMO_LIVELLO = 'reasonance-ultimo-livello';

export const API_PROVIDERS: readonly ApiProviderId[] = [
	'anthropic',
	'openai',
	'google',
	'cerebras',
	'groq',
	'openrouter',
	'moonshot',
	'qwen',
	'zhipu',
	'lumo',
	'custom'
];
/** Etichette leggibili dei provider (per select/annunci/menu). */
export const API_PROVIDER_LABELS: Record<ApiProviderId, string> = {
	anthropic: 'Anthropic (Claude)',
	openai: 'OpenAI (GPT)',
	google: 'Google (Gemini)',
	cerebras: 'Cerebras',
	groq: 'Groq',
	openrouter: 'OpenRouter',
	moonshot: 'Kimi (Moonshot AI)',
	qwen: 'Qwen (Alibaba Cloud)',
	zhipu: 'GLM (Zhipu / Z.ai)',
	lumo: 'Lumo (Proton)',
	get custom() {
		return m.preferenze_provider_personalizzato();
	}
};
/** Gruppi per il selettore provider (nativi / compatibili / personalizzato). */
export const API_PROVIDER_GROUPS: ReadonlyArray<{
	label: string;
	ids: readonly ApiProviderId[];
}> = [
	{
		get label() {
			return m.preferenze_gruppo_nativi();
		},
		ids: ['anthropic', 'openai', 'google']
	},
	{
		get label() {
			return m.preferenze_gruppo_compatibili();
		},
		ids: ['cerebras', 'groq', 'openrouter', 'moonshot', 'qwen', 'zhipu', 'lumo']
	},
	{
		get label() {
			return m.preferenze_gruppo_altro();
		},
		ids: ['custom']
	}
];

/**
 * Canali AI ("come parla Reasonance"). Solo l'ABBONAMENTO (CLI) è un flag: le CHIAVI
 * API non hanno un booleano dedicato — un provider è "attivo" se e solo se ha ≥1 modello
 * abilitato (`enabledModels`), unica fonte di verità (niente stato ridondante/incoerente).
 */
/** I canali accesi: l'abbonamento di Claude (nome storico) e una voce per ogni altra CLI (#209): l'opzione compare in
 *  chat solo se rilevata E accesa. Le chiavi sono le CLI delle ricette (#296 F1). */
export type Channels = { subscription: boolean } & { [K in AltraCli]: boolean };

const PANEL_TAB_VALUES: readonly PanelTab[] = ['preview', 'activity', 'code'];
const DICTATION_MODE_VALUES: readonly DictationMode[] = ['transcribe', 'conversation'];
const VERBOSITY_VALUES: readonly Verbosity[] = ['sentence', 'response', 'interval'];
/** In ordine, dalla più piccola alla più grande: Ctrl/Cmd + e − scorrono questo elenco. */
export const FONT_VALUES: readonly FontSize[] = [
	'small',
	'normal',
	'medium',
	'large',
	'xlarge',
	'xxlarge',
	'double'
];
/** Scala su `<html>` (rem-based): l'intera UI cresce/cala in proporzione. Fino al 125% passi da 12.5%, poi da 25%. */
export const FONT_SCALE: Record<FontSize, string> = {
	small: '87.5%',
	normal: '100%',
	medium: '112.5%',
	large: '125%',
	xlarge: '150%',
	xxlarge: '175%',
	double: '200%'
};

/**
 * La misura nel disegno (design system «La linea del lavoro», `token.css`): `data-misura` su `<html>`, assente per la
 * misura normale: `token.css` fa crescere tutto con questo attributo (PIANO §2.3).
 */
export const MISURA_DEL_DISEGNO: Record<FontSize, string | null> = {
	small: '87',
	normal: null,
	medium: '112',
	large: '125',
	xlarge: '150',
	xxlarge: '175',
	double: '200'
};

/** La misura accanto a `s`: `verso` +1 più grande, −1 più piccola; ai due capi resta dov'è. */
export function fontSizeAccanto(s: FontSize, verso: 1 | -1): FontSize {
	const i = FONT_VALUES.indexOf(s);
	return FONT_VALUES[Math.min(FONT_VALUES.length - 1, Math.max(0, i + verso))] ?? 'normal';
}

/** Un record con una voce (creata da `make`) per ogni provider. */
function perProvider<T>(make: () => T): Record<ApiProviderId, T> {
	return Object.fromEntries(API_PROVIDERS.map((p) => [p, make()])) as Record<ApiProviderId, T>;
}

function read<T extends string>(key: string, values: readonly T[], fallback: T): T {
	if (typeof localStorage === 'undefined') return fallback;
	const v = localStorage.getItem(key);
	return v !== null && (values as readonly string[]).includes(v) ? (v as T) : fallback;
}

function readText(key: string): string {
	if (typeof localStorage === 'undefined') return '';
	return localStorage.getItem(key) ?? '';
}

function readBool(key: string, fallback: boolean): boolean {
	if (typeof localStorage === 'undefined') return fallback;
	const v = localStorage.getItem(key);
	return v === null ? fallback : v === 'true';
}

function isModelInfo(m: unknown): m is ProviderModelInfo {
	return (
		typeof m === 'object' &&
		m !== null &&
		typeof (m as ProviderModelInfo).id === 'string' &&
		typeof (m as ProviderModelInfo).displayName === 'string'
	);
}

/** Cache modelli disponibili per-provider (JSON in localStorage, validata). */
function readProviderModels(): Record<ApiProviderId, ProviderModelInfo[]> {
	const empty = perProvider<ProviderModelInfo[]>(() => []);
	if (typeof localStorage === 'undefined') return empty;
	try {
		const raw = localStorage.getItem(LS_PROVIDER_MODELS);
		const parsed: unknown = raw ? JSON.parse(raw) : {};
		if (typeof parsed !== 'object' || parsed === null) return empty;
		for (const p of API_PROVIDERS) {
			const list = (parsed as Record<string, unknown>)[p];
			if (Array.isArray(list)) empty[p] = list.filter(isModelInfo);
		}
		return empty;
	} catch {
		return empty;
	}
}

/** Modelli ABILITATI per-provider (array di id). */
function readEnabledModels(): Record<ApiProviderId, string[]> {
	const empty = perProvider<string[]>(() => []);
	if (typeof localStorage === 'undefined') return empty;
	try {
		const raw = localStorage.getItem(LS_ENABLED_MODELS);
		const parsed: unknown = raw ? JSON.parse(raw) : {};
		if (typeof parsed !== 'object' || parsed === null) return empty;
		for (const p of API_PROVIDERS) {
			const list = (parsed as Record<string, unknown>)[p];
			if (Array.isArray(list)) empty[p] = list.filter((x): x is string => typeof x === 'string');
		}
		return empty;
	} catch {
		return empty;
	}
}

function readChannels(): Channels {
	// tutto acceso di serie: una CLI nuova (una ricetta in più) compare senza toccare qui
	const fallback = Object.fromEntries([
		['subscription', true],
		...ALTRE_CLI.map((c) => [c, true])
	]) as Channels;
	if (typeof localStorage === 'undefined') return fallback;
	try {
		const raw = localStorage.getItem(LS_CHANNELS);
		const parsed: unknown = raw ? JSON.parse(raw) : null;
		if (typeof parsed !== 'object' || parsed === null) return fallback;
		const p = parsed as Partial<Record<keyof Channels, unknown>>;
		const letto = { ...fallback };
		for (const k of Object.keys(fallback) as (keyof Channels)[]) {
			const v = p[k];
			if (typeof v === 'boolean') letto[k] = v;
		}
		return letto;
	} catch {
		return fallback;
	}
}

function togli(key: string): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.removeItem(key);
	} catch {
		/* storage non disponibile */
	}
}
function write(key: string, value: string): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(key, value);
	} catch {
		/* storage non disponibile: resta in-memory */
	}
}

export function applyFontSize(size: FontSize): void {
	if (typeof document !== 'undefined') {
		const el = document.documentElement;
		const misura = MISURA_DEL_DISEGNO[size];
		if (misura) el.setAttribute('data-misura', misura);
		else el.removeAttribute('data-misura');
	}
}

class Preferences {
	verbosity = $state<Verbosity>('sentence');
	fontSize = $state<FontSize>('normal');
	/** Scarica e installa da solo le nuove versioni (#331, 30/10/2026). Acceso di serie. */
	aggiornamentiAutomatici = $state<boolean>(true);
	/** «Co-authored-by: Reasonance» nei commit che le AI fanno (`coautore.rs`). */
	coautore = $state<boolean>(true);
	/** Suoni di stato (earcon: risposta pronta / errore / serve attenzione). Default OFF (opt-in). */
	sound = $state<boolean>(false);
	/** Notifiche del sistema quando l'AI finisce o si ferma a finestra non in primo piano (#355). Acceso di serie: la
	 *  #355 le vuole e dice solo che si spengono; il disegno approvato mostra l'interruttore acceso. */
	notifications = $state<boolean>(true);
	/** Lettura ad alta voce automatica delle risposte (TTS di sistema, voce #5). Default OFF (opt-in). */
	readAloud = $state<boolean>(false);
	/** Modalità di dettatura: Trascrizione (default) o Conversazione eyes-free. */
	dictationMode = $state<DictationMode>('transcribe');
	/** Canali CLI attivi (claude=subscription + le altre CLI #209). Le chiavi API non hanno flag: vale `enabledModels`. */
	channels = $state<Channels>({
		subscription: true,
		antigravity: true,
		qwen: true,
		codex: true,
		opencode: true,
		qoder: true
	});
	/** Modelli DISPONIBILI per-provider (dalla lista del provider con la chiave salvata). */
	providerModels = $state<Record<ApiProviderId, ProviderModelInfo[]>>(
		perProvider<ProviderModelInfo[]>(() => [])
	);
	/** Modelli ABILITATI per-provider (scelta multipla): quelli offerti nel menu in chat. */
	enabledModels = $state<Record<ApiProviderId, string[]>>(perProvider<string[]>(() => []));
	/** Pannello di lavoro (colonna destra): la scheda e se era aperto si ricordano (#287: dopo un ricaricamento o un
	 *  aggiornamento si ritrova dov'eri). Al primo avvio è chiuso (#207). Si apre a mano, o da solo per l'anteprima pronta
	 *  dove sta accanto; mai più da solo sull'Attività (scelta A del proprietario, 05/11/2026). */
	panelOpen = $state<boolean>(false);
	panelTab = $state<PanelTab>('preview');
	/**
	 * Quanto è larga la chat accanto al risultato, in rem (la misura segue il testo); `null` = la misura di serie (#418).
	 * I limiti non sono qui: li tiene il CSS (`clamp` fra `--conversazione-minima` e `--risultato-minimo`), anche se la
	 * finestra si stringe dopo.
	 */
	colonnaChat = $state<number | null>(null);
	/**
	 * Il risultato è nascosto (#418, «Mostra solo la chat», Ctrl B): vale al computer; al telefono il risultato è già un
	 * foglio a richiesta e la scelta resta ricordata per quando la finestra torna larga.
	 */
	risultatoNascosto = $state<boolean>(false);
	/**
	 * L'AI dell'ultima chat cominciata, come scelta serializzata (`sub:default`, `cli:codex:default`,
	 * `api:groq:…`): la chat nuova riparte da lì (#351). Vuota finché non se ne è usata nessuna.
	 */
	ultimaAi = $state<string>('');
	/**
	 * L'ultimo livello di ragionamento scelto a mano (#417): la chat nuova riparte da lì se il suo modello lo ha, se no
	 * da Automatico. Vuoto = Automatico.
	 */
	ultimoLivello = $state<string>('');

	/** Carica da localStorage e applica gli effetti (font-size sul DOM). Idempotente. */
	init(): void {
		this.verbosity = read(LS_VERBOSITY, VERBOSITY_VALUES, 'sentence');
		this.fontSize = read(LS_FONT, FONT_VALUES, 'normal');
		this.aggiornamentiAutomatici = readBool(LS_AGGIORNAMENTI_AUTOMATICI, true);
		this.coautore = readBool(LS_COAUTORE, true);
		this.sound = readBool(LS_SOUND, false);
		this.notifications = readBool(LS_NOTIFICATIONS, true);
		this.readAloud = readBool(LS_READ_ALOUD, false);
		this.dictationMode = read(LS_DICTATION_MODE, DICTATION_MODE_VALUES, 'transcribe');
		this.channels = readChannels();
		this.providerModels = readProviderModels();
		this.enabledModels = readEnabledModels();
		this.panelOpen = readBool(LS_PANEL_OPEN, false);
		this.panelTab = read(LS_PANEL_TAB, PANEL_TAB_VALUES, 'preview');
		this.colonnaChat = larghezzaRicordata(readText(LS_COLONNA));
		this.risultatoNascosto = readText(LS_RISULTATO) === 'nascosto';
		this.ultimaAi = readText(LS_ULTIMA_AI);
		this.ultimoLivello = readText(LS_ULTIMO_LIVELLO);
		applyFontSize(this.fontSize);
	}

	setPanelOpen(v: boolean): void {
		this.panelOpen = v;
		write(LS_PANEL_OPEN, String(v));
	}

	setPanelTab(t: PanelTab): void {
		this.panelTab = t;
		write(LS_PANEL_TAB, t);
	}

	/** La chat larga `rem` rem; `null` torna alla misura di serie e cancella il ricordo (doppio clic sul confine). */
	setColonnaChat(rem: number | null): void {
		this.colonnaChat = rem;
		if (rem === null) togli(LS_COLONNA);
		else write(LS_COLONNA, rem.toFixed(3));
	}

	setRisultatoNascosto(v: boolean): void {
		this.risultatoNascosto = v;
		if (v) write(LS_RISULTATO, 'nascosto');
		else togli(LS_RISULTATO);
	}

	setUltimaAi(id: string): void {
		this.ultimaAi = id;
		write(LS_ULTIMA_AI, id);
	}

	setUltimoLivello(livello: string): void {
		this.ultimoLivello = livello === 'default' ? '' : livello;
		write(LS_ULTIMO_LIVELLO, this.ultimoLivello);
	}

	setAggiornamentiAutomatici(v: boolean): void {
		this.aggiornamentiAutomatici = v;
		write(LS_AGGIORNAMENTI_AUTOMATICI, String(v));
	}

	/** Vale dalla prossima AI che parte: un processo già vivo tiene l'ambiente con cui è nato. */
	setCoautore(v: boolean): void {
		this.coautore = v;
		write(LS_COAUTORE, String(v));
	}

	setSound(v: boolean): void {
		this.sound = v;
		write(LS_SOUND, String(v));
	}

	setNotifications(v: boolean): void {
		this.notifications = v;
		write(LS_NOTIFICATIONS, String(v));
	}

	setReadAloud(v: boolean): void {
		this.readAloud = v;
		write(LS_READ_ALOUD, String(v));
	}

	setDictationMode(m: DictationMode): void {
		this.dictationMode = m;
		write(LS_DICTATION_MODE, m);
	}

	/** Attiva/disattiva un canale ("come parla Reasonance"). */
	setChannel(which: keyof Channels, on: boolean): void {
		this.channels = { ...this.channels, [which]: on };
		write(LS_CHANNELS, JSON.stringify(this.channels));
	}

	/** Aggiorna i modelli DISPONIBILI di un provider; di default abilita tutti i nuovi la
	 *  prima volta, e pota gli abilitati non più disponibili. */
	setProviderModels(provider: ApiProviderId, models: ProviderModelInfo[]): void {
		this.providerModels = { ...this.providerModels, [provider]: models };
		write(LS_PROVIDER_MODELS, JSON.stringify(this.providerModels));
		const available = new Set(models.map((m) => m.id));
		const current = this.enabledModels[provider];
		// Prima configurazione (nessun abilitato) → abilita tutti; altrimenti pota ai disponibili.
		const next =
			current.length === 0 ? models.map((m) => m.id) : current.filter((id) => available.has(id));
		this.setEnabledModels(provider, next);
	}

	/** `true` se il canale API-diretta è attivo: almeno un provider con ≥1 modello abilitato
	 *  (unica fonte di verità del canale API, vedi `Channels`). Usato dal gate d'avvio (#209). */
	anyApiModelEnabled(): boolean {
		return API_PROVIDERS.some((p) => (this.enabledModels[p]?.length ?? 0) > 0);
	}

	/** Imposta l'insieme di modelli abilitati per un provider. */
	setEnabledModels(provider: ApiProviderId, ids: string[]): void {
		this.enabledModels = { ...this.enabledModels, [provider]: ids };
		write(LS_ENABLED_MODELS, JSON.stringify(this.enabledModels));
	}

	/** Abilita/disabilita un singolo modello di un provider. */
	toggleModel(provider: ApiProviderId, id: string, on: boolean): void {
		const current = this.enabledModels[provider];
		const next = on
			? current.includes(id)
				? current
				: [...current, id]
			: current.filter((x) => x !== id);
		this.setEnabledModels(provider, next);
	}

	setVerbosity(v: Verbosity): void {
		this.verbosity = v;
		write(LS_VERBOSITY, v);
	}

	setFontSize(s: FontSize): void {
		this.fontSize = s;
		write(LS_FONT, s);
		applyFontSize(s);
	}
}

export const preferences = new Preferences();
