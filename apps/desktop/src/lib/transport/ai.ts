/**
 * Chi lavora con te: il nome dell'AI, la sua iniziale
 * nel tondo, la sua tinta e come è collegata, a partire dalla scelta del modello. Le famiglie raggruppano le voci del
 * menu: una riga per AI, i suoi modelli come scelte dentro la riga.
 */
import { API_PROVIDER_LABELS } from '../preferences.svelte';
import { tintaDi } from '../shell/progetti';
import type { ModelOption, ModelSelection } from '../chat/modelSelection';
import { ricetta, ritirata, tipoDiAccesso, type TipoDiAccesso } from './recipes';
import type { CliId as CliTutte } from './cli';
import { m } from '../paraglide/messages.js';
import { profili } from './profili.svelte';

export interface IdentitaAi {
	/** La chiave della famiglia: `sub`, `cli:codex`, `api:openrouter`. */
	chiave: string;
	nome: string;
	iniziale: string;
	tinta: string;
	/** Come è collegata, in voce dati: «abbonamento», «account ChatGPT», «chiave API». È da mostrare: per decidere c'è `comeTipo`. */
	come: string;
	/** Che specie di accesso è, come valore stabile (mai una parola della lingua): per chi compone frasi diverse. */
	comeTipo: TipoDiAccesso | 'chiave';
	/** Il gruppo del menu. */
	gruppo: 'computer' | 'chiave';
	/**
	 * Il nome dell'account con cui lavora, solo se l'AI ne ha più d'uno (#373): «lavoro@studio.it», «Account 2». Con un
	 * account solo non c'è, e l'AI non si nomina con l'account.
	 */
	account?: string;
}

/** «Claude · lavoro@studio.it»: l'AI e, se ne ha più d'uno, l'account (la frase della testata, C28). */
export function nomeConAccount(ai: Pick<IdentitaAi, 'nome' | 'account'>): string {
	return ai.account ? `${ai.nome} · ${ai.account}` : ai.nome;
}

/** La CLI di una famiglia: `sub` è Claude (nome storico), `cli:codex` è Codex; le chiavi non ne hanno. */
export function cliDellaFamiglia(chiave: string): CliTutte | null {
	if (chiave === 'sub' || chiave.startsWith('sub@')) return 'claude';
	if (!chiave.startsWith('cli:')) return null;
	return chiave.slice(4).split('@')[0] as CliTutte;
}

/** L'account aggiunto di una famiglia (`sub@p-0123abcd`, `cli:codex@p-0123abcd`); niente per quello di sempre. */
export function accountDellaFamiglia(chiave: string): string | null {
	const i = chiave.indexOf('@');
	return i >= 0 ? chiave.slice(i + 1) : null;
}

/** Nessuna AI accesa né collegata: la frase della home non deve promettere Claude (e2e, 03/11/2026). */
export const NESSUNA: IdentitaAi = {
	chiave: 'nessuna',
	get nome() {
		return m.transport_ai_da_collegare();
	},
	iniziale: '?',
	tinta: '--testo-3',
	get come() {
		return m.transport_ai_nessuna_accesa();
	},
	comeTipo: 'altro',
	gruppo: 'computer'
};

/** Come si presenta una CLI, dalla sua ricetta (#296 F1): nome, iniziale, tinta e come è collegata. */
function dallaRicetta(
	cli: CliTutte
): Pick<IdentitaAi, 'nome' | 'iniziale' | 'tinta' | 'come' | 'comeTipo'> {
	const r = ricetta(cli);
	return {
		nome: r.displayName,
		iniziale: r.presentation.initial,
		tinta: `--tinta-${r.presentation.tint}`,
		come: r.presentation.connectedVia,
		comeTipo: tipoDiAccesso(cli)
	};
}

/**
 * L'AI di questa scelta può usare l'anteprima (#262)? Col canale API sì: gli strumenti glieli dà Reasonance stessa. Una
 * CLI sì se la sua ricetta riceve il nostro server MCP (`mcpInject`) e il server è acceso. Una CLI ritirata no.
 */
export function puoUsareLAnteprima(
	sel: ModelSelection | null | undefined,
	serverAcceso: boolean
): boolean {
	if (sel?.channel === 'api') return true;
	const cli = !sel || sel.channel === 'subscription' ? 'claude' : sel.cli;
	if (ritirata(cli)) return false;
	return serverAcceso && ricetta(cli as CliTutte).mcpInject !== 'none';
}

export function identita(sel: ModelSelection | null | undefined): IdentitaAi {
	if (!sel || sel.channel === 'subscription') {
		const profilo = sel?.profile;
		const account = profili.nomeSeServe('claude', profilo);
		return {
			chiave: profilo ? `sub@${profilo}` : 'sub',
			...dallaRicetta('claude'),
			gruppo: 'computer',
			...(account ? { account } : {})
		};
	}
	if (sel.channel === 'cli') {
		// una chat salvata con una CLI che non c'è più (Gemini, #359) si presenta ancora col suo nome
		const r = ritirata(sel.cli);
		const chi = r
			? {
					nome: r.nome,
					iniziale: r.iniziale,
					tinta: `--tinta-${r.tinta}`,
					come: r.come,
					comeTipo: 'altro' as const
				}
			: dallaRicetta(sel.cli);
		const account = r ? undefined : profili.nomeSeServe(sel.cli, sel.profile);
		return {
			chiave: sel.profile ? `cli:${sel.cli}@${sel.profile}` : `cli:${sel.cli}`,
			...chi,
			gruppo: 'computer',
			...(account ? { account } : {})
		};
	}
	const nome = API_PROVIDER_LABELS[sel.provider] ?? sel.provider;
	return {
		chiave: `api:${sel.provider}`,
		nome,
		iniziale: (nome.match(/[\p{L}\p{N}]/u)?.[0] ?? '·').toUpperCase(),
		tinta: tintaDi(sel.provider),
		come: m.transport_ai_chiave_api(),
		comeTipo: 'chiave',
		gruppo: 'chiave'
	};
}

/**
 * Il nome di un modello come lo dice la CLI (#350): «claude-sonnet-5-5» → «Sonnet 5.5». Gli altri restano come sono
 * (si mostrano in voce dati): `gpt-5.2-codex`, `qwen3-coder-plus`.
 */
export function nomeDelModello(id: string): string {
	const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[^\]]*\])?$/.exec(id);
	if (!m) return id;
	const [, famiglia = '', maggiore, minore] = m;
	return `${famiglia.charAt(0).toUpperCase()}${famiglia.slice(1)} ${maggiore}${minore ? `.${minore}` : ''}`;
}

/** Il nome del modello dentro la famiglia: «Automatico», «Opus», «gpt-5». */
export function nomeModello(o: ModelOption): string {
	const i = o.label.lastIndexOf(' — ');
	return i >= 0 ? o.label.slice(i + 3) : o.label;
}

export interface FamigliaAi extends IdentitaAi {
	opzioni: ModelOption[];
	/** C'è ma non ha l'accesso (#351): il menu lo dice al posto di «come». */
	daCollegare: boolean;
	/** C'è ma è troppo vecchia (#378): il menu lo dice, e non si sceglie. */
	daAggiornare: boolean;
}

/** Le voci del menu raggruppate per AI, nell'ordine in cui arrivano. */
export function famiglie(opzioni: readonly ModelOption[]): FamigliaAi[] {
	const out = new Map<string, FamigliaAi>();
	for (const o of opzioni) {
		const id = identita(o.selection);
		const f = out.get(id.chiave);
		if (f) f.opzioni.push(o);
		else
			out.set(id.chiave, {
				...id,
				opzioni: [o],
				daCollegare: o.daCollegare === true,
				daAggiornare: o.daAggiornare === true
			});
	}
	return [...out.values()];
}

/**
 * Le righe di un menu che è già aperto: ferme dove sono (corsa dell'avvio, #373). I controlli delle AI finiscono uno alla
 * volta, e chi apre il menu nel primo secondo ha davanti solo quelle che hanno già risposto: se Antigravity risponde adesso
 * e la sua riga si inserisce sopra quella di Codex, la mano che stava per toccare Codex tocca Antigravity (o, se la riga
 * arriva fra il tocco e il rilascio, non tocca niente e il menu resta aperto). Le righe di quando il menu si è aperto
 * (`viste`) restano com'erano, con le loro scelte dentro (un modello nuovo di Claude, che la CLI dice dopo, non allunga la
 * riga e non sposta quelle sotto); un'AI che finisce il controllo a menu aperto (`ora`) si aggiunge **in fondo**, dove
 * non sposta nessuno, e alla prossima apertura va al suo posto. `inFondo` falso: il menu cresce verso l'alto (il foglio
 * del telefono sta attaccato al bordo di sotto), e una riga aggiunta in fondo sposterebbe tutte le altre; allora le nuove
 * aspettano la prossima apertura.
 */
export function righeFerme(
	viste: readonly FamigliaAi[],
	ora: readonly FamigliaAi[],
	inFondo: boolean
): FamigliaAi[] {
	if (!inFondo) return [...viste];
	const chiavi = new Set(viste.map((f) => f.chiave));
	return [...viste, ...ora.filter((f) => !chiavi.has(f.chiave))];
}
