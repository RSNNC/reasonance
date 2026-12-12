/**
 * Le AI del computer e le chiavi API, senza il disegno (porting del design system, passo 0: uscito da `ImpAi.svelte` e
 * `ChiaveApi.svelte`). Le sei CLI dalla loro ricetta e il loro stato (collegata, da collegare, da aggiornare, non
 * installata), il ricontrollo senza riavviare, «Collega»; le chiavi API salvate nel portachiavi del sistema (la chiave
 * si prova prima di salvarla e non torna mai indietro all'interfaccia), i modelli accesi, l'endpoint personalizzato.
 *
 * Non sa come si disegna (`tests/logica-senza-interfaccia.test.ts`): le parole degli stati, i segnaposto, le note dei
 * fornitori, i menu e il fuoco restano nella schermata.
 *
 * Si crea mentre la schermata nasce, poi `collega()` durante l'inizializzazione (legge il portachiavi).
 */
import { inTauri, probeChannel, TUTTE_LE_CLI, type CliId } from './cli';
import { ricetta } from './recipes';
import { startupState } from './startupState.svelte';
import { providerClient, type ProviderClient } from './provider-client';
import {
	API_PROVIDERS,
	API_PROVIDER_LABELS,
	preferences,
	type ApiProviderId,
	type Channels,
	type ProviderModelInfo
} from '../preferences.svelte';
import { ui } from '../lavoro/stato.svelte';
import { registra, registraErrore } from '../registro.svelte';
import { m } from '../paraglide/messages.js';
import { profili } from './profili.svelte';

/** Una CLI del computer, come la presenta la sua ricetta (#296 F1). */
export interface CliDelComputer {
	cli: CliId;
	canale: keyof Channels;
	nome: string;
	iniziale: string;
	tinta: string;
	/** Il comando della CLI, per la frase di che cosa fa. */
	comando: string;
	/** Che cosa fa, una volta trovata (il testo di sempre). */
	frase: string;
	/** Dove si installa (la documentazione del produttore). */
	installa: string;
}

/** Le sei CLI dalla loro ricetta: prima era una lista scritta nelle Impostazioni, ripetuta nel primo avvio. */
export const CLI_DEL_COMPUTER: readonly CliDelComputer[] = TUTTE_LE_CLI.map((cli) => {
	const r = ricetta(cli);
	return {
		cli,
		canale: cli === 'claude' ? 'subscription' : cli,
		nome: r.presentation.productName,
		iniziale: r.presentation.initial,
		tinta: `--tinta-${r.presentation.tint}`,
		comando: r.binary,
		frase: r.presentation.settingsLine,
		installa: r.presentation.installUrl
	};
});

export type StatoCli =
	'collegata' | 'da-collegare' | 'da-aggiornare' | 'non-installata' | 'controllo';

/** Lo stato di una CLI dalla sua sonda: per tutte e sei si chiede alla CLI se ha l'accesso (#351). */
export function statoDi(c: Pick<CliDelComputer, 'cli'>): StatoCli {
	const sonda = startupState.clis[c.cli];
	if (!sonda) return 'controllo';
	if (!sonda.detect.installed) return 'non-installata';
	if (sonda.detect.tooOld) return 'da-aggiornare';
	return sonda.ready ? 'collegata' : 'da-collegare';
}
/** La versione trovata, se è una versione vera. */
export const versione = (c: Pick<CliDelComputer, 'cli'>): string => {
	const v = startupState.clis[c.cli]?.detect.version;
	return v && v !== 'dev' ? v : '';
};
export const usabile = (s: StatoCli): boolean => s === 'collegata';
/** La risposta della CLI quando dice di no, così com'è: aiuta a capire che cosa manca (o un controllo che sbaglia). */
export const dettaglio = (c: Pick<CliDelComputer, 'cli'>): string =>
	startupState.clis[c.cli]?.detail ?? '';

/** Quanti modelli di una chiave sono nel menu della domanda (la casella principale è a tre stati). */
export function modelliAccesi(
	available: readonly ProviderModelInfo[],
	enabled: readonly string[]
): { totale: number; accesi: number; tutti: boolean; nessuno: boolean } {
	const totale = available.length;
	const accesi = available.filter((m) => enabled.includes(m.id)).length;
	return { totale, accesi, tutti: totale > 0 && accesi === totale, nessuno: accesi === 0 };
}

/** Ciò che le chiavi ricevono dalla schermata. Si leggono sempre da qui: con i getter restano vivi. */
export interface PropsChiavi {
	/** Nei test si inietta un client finto; fuori da Tauri, senza client, le chiavi non si gestiscono. */
	client?: ProviderClient | undefined;
}

/** Ciò che tocca lo schermo, e quindi fa la schermata. */
export interface AgganciChiavi {
	/** Il fuoco nel campo della chiave, dopo aver scelto il fornitore. */
	fuocoChiave?: () => void;
}

export class Chiavi {
	#p: PropsChiavi;
	#agganci: AgganciChiavi;

	gestite = $derived.by<ProviderClient | null>(
		() => this.#p.client ?? (inTauri() ? providerClient : null)
	);

	// ---------- Sul computer ----------
	nessunaCli = $derived(CLI_DEL_COMPUTER.every((c) => statoDi(c) === 'non-installata'));
	/** La CLI senza i passi del login aperta con la frase di sempre (si fa nel terminale) e «ricontrolla». */
	aperta = $state<CliId | null>(null);
	ricontrollo = $state(false);
	esitoCli = $state('');

	// ---------- Con una chiave ----------
	conChiave = $state<Record<ApiProviderId, boolean>>(
		Object.fromEntries(API_PROVIDERS.map((p) => [p, false])) as Record<ApiProviderId, boolean>
	);
	baseSalvata = $state('');
	carico = $state(true);
	salvate = $derived(API_PROVIDERS.filter((p) => this.conChiave[p]));
	/**
	 * Il menu della domanda non ha niente di pronto se non c'è un'AI collegata e accesa, o una chiave con almeno un
	 * modello (una CLI «da collegare» compare nel menu, ma non parte da sola: #351).
	 */
	qualcosaAcceso = $derived(
		CLI_DEL_COMPUTER.some((c) => preferences.channels[c.canale] && startupState.cliReady(c.cli)) ||
			this.salvate.some((p) => preferences.enabledModels[p].length > 0)
	);

	// La pagina della chiave (aggiungerne una, o quella di una chiave salvata)
	modulo = $state(false);
	/** La chiave salvata di cui si guarda la pagina; `null` = «Aggiungi una chiave». */
	diChi = $state<ApiProviderId | null>(null);
	fornitore = $state<ApiProviderId>('anthropic');
	/** Il campo da correggere, quando la prova non è partita o la chiave è stata rifiutata. */
	campoErrato = $state<'chiave' | 'base' | null>(null);
	chiave = $state('');
	base = $state('');
	provo = $state(false);
	esito = $state('');
	errore = $state('');
	/** La riga del registro dell'ultimo errore della prova, per «Vedi i dettagli» (D23). */
	erroreRegistro = $state<number | null>(null);

	constructor(p: PropsChiavi, agganci: AgganciChiavi = {}) {
		this.#p = p;
		this.#agganci = agganci;
	}

	/** Da chiamare mentre la schermata nasce: legge il portachiavi. */
	collega(): void {
		$effect(() => {
			void this.aggiorna();
		});
	}

	/** «Collega» apre la finestra «Collega» (#200); una ricetta senza i passi del login ha la frase di sempre. */
	collegaCli = (cli: CliId): void => {
		if (ricetta(cli).login) ui.apriCollega(cli);
		else this.aperta = this.aperta === cli ? null : cli;
	};
	ricontrolla = async (quali: readonly CliId[] = TUTTE_LE_CLI): Promise<void> => {
		if (this.ricontrollo) return;
		this.ricontrollo = true;
		this.esitoCli = m.transport_chiavi_controllo();
		try {
			const sonde = await Promise.all(quali.map((c) => probeChannel(c)));
			for (const s of sonde) startupState.setCliProbe(s);
			// anche gli account (#373, F22, P21): chi sono e se hanno l'accesso si rilegge, quello di sempre compreso (può essere cambiato fuori
			// da Reasonance: un login rifatto nel terminale), prima di contare le AI pronte e di chiedere i modelli di chi si usa
			await Promise.all(
				profili
					.cliConProfili(quali)
					.map((c) => (startupState.cliDetected(c) ? profili.carica(c) : undefined))
			);
			startupState.chiediModelli(quali);
			const pronte = sonde.filter((s) => startupState.cliReady(s.cli)).length;
			this.esitoCli =
				pronte === 0
					? m.transport_chiavi_nessuna_pronta()
					: pronte === 1
						? m.transport_chiavi_pronte_una({ n: pronte })
						: m.transport_chiavi_pronte_molte({ n: pronte });
			if (this.aperta && startupState.cliReady(this.aperta)) this.aperta = null;
		} finally {
			this.ricontrollo = false;
		}
	};

	/** Quali fornitori hanno una chiave nel portachiavi; il menu della domanda segue lo stato vero. */
	aggiorna = async (): Promise<void> => {
		const gestite = this.gestite;
		if (!gestite) {
			this.carico = false;
			return;
		}
		this.carico = true;
		const poi = Object.fromEntries(
			await Promise.all(
				API_PROVIDERS.map(async (p) => {
					try {
						return [p, await gestite.keyStatus(p)] as const;
					} catch {
						return [p, false] as const;
					}
				})
			)
		) as Record<ApiProviderId, boolean>;
		this.conChiave = poi;
		// il menu della domanda segue lo stato vero del portachiavi
		for (const p of API_PROVIDERS) startupState.setApiKeyed(p, poi[p]);
		// il modulo propone il primo fornitore senza chiave
		const libero = API_PROVIDERS.find((p) => !poi[p]);
		if (!this.diChi && libero && poi[this.fornitore]) this.fornitore = libero;
		if (poi.custom) {
			try {
				this.baseSalvata = (await gestite.customBase()) ?? '';
			} catch {
				this.baseSalvata = '';
			}
		}
		this.carico = false;
	};

	/** Apre la pagina di una chiave salvata, o quella per aggiungerne una (`undefined`). */
	apri = (p?: ApiProviderId): void => {
		this.diChi = p ?? null;
		if (p) this.fornitore = p;
		this.chiave = '';
		this.base = '';
		this.errore = '';
		this.campoErrato = null;
	};
	scegliFornitore = (p: ApiProviderId): void => {
		this.fornitore = p;
		this.chiave = '';
		this.base = '';
		this.errore = '';
		this.campoErrato = null;
		this.esito = '';
		this.#agganci.fuocoChiave?.();
	};
	/** Un indirizzo vero per l'endpoint personalizzato: comincia con http:// o https://. */
	static indirizzoValido(b: string): boolean {
		try {
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- si legge e si butta: niente da osservare
			return /^https?:$/.test(new URL(b.trim()).protocol);
		} catch {
			return false;
		}
	}
	/**
	 * Prova la chiave col fornitore e, se va, la salva. Un campo vuoto o un indirizzo che non è un indirizzo si dicono
	 * prima della prova (`errore` e `campoErrato`), senza provare niente.
	 */
	provaESalva = async (): Promise<void> => {
		const gestite = this.gestite;
		const p = this.fornitore;
		const k = this.chiave.trim();
		if (this.provo || !gestite) return;
		if (p === 'custom' && !Chiavi.indirizzoValido(this.base)) {
			this.errore = m.transport_chiavi_indirizzo_non_valido();
			this.campoErrato = 'base';
			return;
		}
		if (!k) {
			this.errore = m.transport_chiavi_campo_vuoto();
			this.campoErrato = 'chiave';
			return;
		}
		this.provo = true;
		this.errore = '';
		this.erroreRegistro = null;
		this.campoErrato = null;
		this.esito = m.transport_chiavi_verifica();
		try {
			const modelli = await gestite.setKey(p, k, p === 'custom' ? this.base.trim() : undefined);
			// alla prima configurazione si accendono tutti i modelli
			preferences.setProviderModels(p, modelli);
			this.conChiave = { ...this.conChiave, [p]: true };
			startupState.setApiKeyed(p, true);
			if (p === 'custom') this.baseSalvata = this.base.trim();
			this.chiave = '';
			this.base = '';
			const fornitore = API_PROVIDER_LABELS[p];
			const n = modelli.length;
			this.esito =
				n === 1
					? m.transport_chiavi_salvata_uno({ fornitore, n })
					: m.transport_chiavi_salvata_molti({ fornitore, n });
			this.modulo = false;
			// la pagina resta: diventa quella della chiave salvata, con i modelli da offrire
			this.diChi = p;
			registra(
				m.registro_area_chiavi(),
				n === 1
					? m.transport_chiavi_funziona_uno({ fornitore, n })
					: m.transport_chiavi_funziona_molti({ fornitore, n })
			);
		} catch (e) {
			this.esito = '';
			this.errore = e instanceof Error ? e.message : String(e);
			this.erroreRegistro = registraErrore(
				m.registro_area_chiavi(),
				m.transport_chiavi_non_accettata({ fornitore: API_PROVIDER_LABELS[p] }),
				this.errore,
				[k]
			);
			this.campoErrato = 'chiave';
		} finally {
			this.provo = false;
		}
	};
	togli = async (p: ApiProviderId): Promise<void> => {
		const gestite = this.gestite;
		if (!gestite) return;
		try {
			await gestite.clearKey(p);
			preferences.setProviderModels(p, []);
			this.conChiave = { ...this.conChiave, [p]: false };
			startupState.setApiKeyed(p, false);
			if (p === 'custom') this.baseSalvata = '';
			if (this.diChi === p) this.diChi = null;
			this.esito = m.transport_chiavi_rimossa({ fornitore: API_PROVIDER_LABELS[p] });
			this.errore = '';
		} catch (e) {
			this.errore = e instanceof Error ? e.message : String(e);
		}
	};
	/** Chiede di nuovo l'elenco dei modelli al fornitore; tiene accesi quelli ancora disponibili. */
	rinfresca = async (p: ApiProviderId): Promise<void> => {
		const gestite = this.gestite;
		if (!gestite) return;
		try {
			const modelli = await gestite.models(p);
			preferences.setProviderModels(p, modelli);
			this.esito =
				modelli.length === 1
					? m.transport_chiavi_modelli_uno({ fornitore: API_PROVIDER_LABELS[p], n: 1 })
					: m.transport_chiavi_modelli_molti({
							fornitore: API_PROVIDER_LABELS[p],
							n: modelli.length
						});
			this.errore = '';
		} catch (e) {
			this.errore = e instanceof Error ? e.message : String(e);
		}
	};
	/** Tutti i modelli di una chiave nel menu, o nessuno. */
	tutti = (p: ApiProviderId, acceso: boolean): void => {
		preferences.setEnabledModels(p, acceso ? preferences.providerModels[p].map((m) => m.id) : []);
	};
}
