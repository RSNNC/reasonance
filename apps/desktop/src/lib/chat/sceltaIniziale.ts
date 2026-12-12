/**
 * Con chi parte una chat nuova (#351).
 *
 * Il difetto: all'avvio le sonde delle AI rispondono ognuna quando può, e la chat nuova prendeva la prima della lista
 * delle sonde **già finite**. Se Qwen (installata, senza accesso) rispondeva prima di Claude, la home diceva «con Qwen»
 * per un attimo, e chi scriveva subito mandava il messaggio a Qwen e riceveva un errore.
 *
 * La regola:
 * 1. si riparte dall'AI **usata l'ultima volta** (`preferences.ultimaAi`); finché la sua sonda non ha risposto si
 *    aspetta, e l'interfaccia lo dice («Controllo Claude…»): l'AI non cambia sotto gli occhi;
 * 2. se quella non c'è più, o non ha l'accesso, si prende la prima **pronta** nell'ordine del menu, ma solo quando i
 *    canali che le stanno davanti hanno risposto: così non si salta da una all'altra;
 * 3. un'AI «da collegare» non si sceglie mai da sola; a mano sì (il controllo dell'accesso può sbagliare), e resta la
 *    scelta se è quella voluta e non ce n'è nessuna pronta;
 * 4. un'AI «da aggiornare» (#378: più vecchia della minima della sua ricetta) non si sceglie mai: non partirebbe.
 */
import { ALTRE_CLI, type CliId as CliTutte, type CliProbe } from '../transport/cli';
import type { ApiProviderId, Channels } from '../preferences.svelte';
import type { ModelOption } from './modelSelection';

/** Lo stato di un canale per la scelta: pronto, presente senza accesso, sonda in corso, assente o spento. */
export type StatoCanale = 'pronto' | 'da-collegare' | 'da-aggiornare' | 'controllo' | 'assente';

export interface Canale {
	/** La chiave della famiglia, come in `identita`: `sub`, `cli:codex`, `api:openrouter`. */
	chiave: string;
	stato: StatoCanale;
}

/**
 * La chiave del canale di una scelta serializzata: `sub:opus` → `sub`, `cli:codex:default` → `cli:codex`. L'account
 * aggiunto (#373) non cambia il canale: `sub@p-0123abcd:opus` → `sub`, `cli:codex@p-0123abcd:default` → `cli:codex`.
 */
export function canaleDi(id: string): string {
	if (/^sub(@[^:]*)?:/.test(id)) return 'sub';
	const [tipo, nome] = id.split(':');
	return tipo && nome ? `${tipo}:${nome.split('@')[0]}` : '';
}

/**
 * I canali nell'ordine del menu (Claude, le altre CLI, le chiavi), ciascuno col suo stato. Sonda assente = ancora in
 * corso; una chiave non ancora confermata dal portachiavi = in corso.
 */
export function statoCanali(args: {
	accesi: Channels;
	sonde: Partial<Record<CliTutte, CliProbe>>;
	enabledModels: Partial<Record<ApiProviderId, readonly string[]>>;
	apiKeyed: Partial<Record<ApiProviderId, boolean>>;
	/** Le AI il cui account di sempre non ha l'accesso ma un account aggiunto sì (#373): si offrono lo stesso. */
	contiPronti?: Partial<Record<CliTutte, boolean>>;
}): Canale[] {
	const cli = (acceso: boolean, p: CliProbe | undefined, conto?: boolean): StatoCanale =>
		!acceso
			? 'assente'
			: !p
				? 'controllo'
				: !p.detect.installed
					? 'assente'
					: p.detect.tooOld
						? 'da-aggiornare'
						: p.ready || conto
							? 'pronto'
							: 'da-collegare';
	const out: Canale[] = [
		{
			chiave: 'sub',
			stato: cli(args.accesi.subscription, args.sonde.claude, args.contiPronti?.claude)
		}
	];
	for (const c of ALTRE_CLI)
		out.push({
			chiave: `cli:${c}`,
			stato: cli(args.accesi[c], args.sonde[c], args.contiPronti?.[c])
		});
	for (const p of Object.keys(args.enabledModels) as ApiProviderId[]) {
		if ((args.enabledModels[p]?.length ?? 0) === 0) continue;
		const k = args.apiKeyed[p];
		out.push({
			chiave: `api:${p}`,
			stato: k === undefined ? 'controllo' : k ? 'pronto' : 'assente'
		});
	}
	return out;
}

export interface Scelta {
	/** La scelta serializzata, o '' se non c'è ancora (o non c'è nessuna AI pronta). */
	id: string;
	/** Il canale di cui si aspetta la sonda prima di poter inviare, o `null`. */
	attende: string | null;
}

/** La scelta della chat nuova, dati il menu, lo stato dei canali e l'AI usata l'ultima volta. */
export function sceltaIniziale(
	opzioni: readonly ModelOption[],
	canali: readonly Canale[],
	preferita: string
): Scelta {
	const pronte = opzioni.filter((o) => !o.daCollegare && !o.daAggiornare);
	const primaDi = (chiave: string) => pronte.find((o) => canaleDi(o.id) === chiave);
	if (preferita) {
		const chiave = canaleDi(preferita);
		const stato = canali.find((c) => c.chiave === chiave)?.stato;
		if (stato === 'controllo') return { id: preferita, attende: chiave };
		if (stato === 'pronto') {
			// lo stesso modello se c'è ancora, se no il primo della stessa AI (un modello API spento nel frattempo)
			const stessa = pronte.find((o) => o.id === preferita) ?? primaDi(chiave);
			if (stessa) return { id: stessa.id, attende: null };
		}
	}
	for (const c of canali) {
		if (c.stato === 'controllo') return { id: '', attende: c.chiave };
		if (c.stato !== 'pronto') continue;
		const o = primaDi(c.chiave);
		if (o) return { id: o.id, attende: null };
	}
	// nessuna pronta, nessuna in controllo: resta quella che la persona ha voluto, anche «da collegare» («usala lo
	// stesso» nel benvenuto: il controllo dell'accesso può sbagliare, e non deve chiudere fuori nessuno)
	if (preferita && opzioni.some((o) => o.id === preferita && !o.daAggiornare))
		return { id: preferita, attende: null };
	return { id: '', attende: null };
}
