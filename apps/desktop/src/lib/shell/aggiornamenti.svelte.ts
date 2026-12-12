/**
 * Aggiornamenti AUTOMATICI (#331; richiesta dell'utente del 30/10/2026: «le build si scarichino
 * automaticamente da github e l'applicativo si aggiorni ad ogni nuova release»).
 *
 * Il ciclo (come Zed, VS Code, GitHub Desktop, Obsidian: ricerca del 30/10): controlla all'avvio e
 * poi ogni ora; se c'è una versione nuova e gli aggiornamenti
 * automatici sono accesi (di serie), la SCARICA e la prepara da sé, con la firma verificata; poi
 * dice che è pronta. Non riavvia mai da solo: nel processo ci sono le CLI e le chat dell'utente, e un
 * riavvio forzato le interromperebbe. Si applica al prossimo avvio o con «Riavvia adesso».
 * Con gli automatici spenti si torna al vecchio modo: avviso «Aggiornamento disponibile» e il
 * download parte solo se lo chiedi.
 *
 * Due motori con le stesse tre operazioni, scelti da Rust (`updater_uses_tauri`):
 * - Linux: il nostro updater (`updater.rs`): `apply_update` scarica, verifica e SOSTITUISCE il
 *   binario (il processo in corso continua col vecchio); `riavvia_app` riparte col nuovo.
 * - Windows/macOS: il plugin di Tauri: `download()` ora, `install()` quando l'utente riavvia
 *   O QUANDO CHIUDE L'APP (`applicaAllaChiusura`, senza riaprirla): su Windows la versione scaricata
 *   vive in memoria, e chi chiude l'app senza premere «Riavvia adesso» non si aggiornerebbe mai.
 *   Su Linux non serve: il binario è già sostituito, il prossimo avvio è la versione nuova.
 */
import { invoke } from '@tauri-apps/api/core';
import type { Update } from '@tauri-apps/plugin-updater';
import { registra, registraErrore } from '../registro.svelte';
import { m } from '../paraglide/messages.js';

/** Ogni quanto si ricontrolla mentre l'app resta aperta (Zed e VS Code: un'ora). */
export const INTERVALLO_MS = 60 * 60 * 1000;

export type Fase =
	| 'fermo' // nessun controllo ancora
	| 'controllo' // sto chiedendo a GitHub
	| 'aggiornato' // hai già l'ultima
	| 'disponibile' // c'è una versione nuova, non scaricata (automatici spenti)
	| 'scarico' // la sto scaricando e verificando
	| 'pronto' // scaricata e verificata: parte al prossimo avvio o con «Riavvia adesso»
	| 'errore'
	| 'gestito'; // l'ha installata il gestore dei pacchetti (AUR): gli aggiornamenti arrivano da lì

export interface Novita {
	readonly versione: string;
	readonly attuale: string;
	readonly note: string;
}

/** Le operazioni di un motore. `scarica` prepara tutto senza toccare il processo in corso. */
export interface Motore {
	/** Installata dal gestore dei pacchetti (es. AUR): niente aggiornamenti nostri. */
	readonly gestitoDalSistema?: boolean;
	controlla(): Promise<Novita | null>;
	scarica(): Promise<void>;
	applica(): Promise<void>;
	/** Installa mentre l'app si chiude, senza riaprirla. Solo dove serve (Windows/macOS). */
	applicaAllaChiusura?(): Promise<void>;
}

type InfoRust = { version: string; current: string; notes: string };

export function motoreLinux(gestitoDalSistema = false): Motore {
	return {
		gestitoDalSistema,
		async controlla() {
			const u = await invoke<InfoRust | null>('check_update');
			return u ? { versione: u.version, attuale: u.current, note: u.notes } : null;
		},
		async scarica() {
			await invoke<string>('apply_update');
		},
		async applica() {
			await invoke('riavvia_app');
		}
	};
}

export function motoreTauri(): Motore {
	let update: Update | null = null;
	return {
		async controlla() {
			const { check } = await import('@tauri-apps/plugin-updater');
			update = await check();
			return update
				? { versione: update.version, attuale: update.currentVersion, note: update.body ?? '' }
				: null;
		},
		async scarica() {
			if (!update) throw new Error(m.shell_aggiornamenti_nessuno_da_scaricare());
			await update.download();
		},
		async applica() {
			if (!update) throw new Error(m.shell_aggiornamenti_nessuno_da_installare());
			// Su Windows `install()` lancia l'installatore e chiude l'app con `exit(0)`: le CLI vanno
			// chiuse PRIMA, o resterebbero orfane (vedi `chiudi_tutte_le_cli`). Su macOS si riparte.
			await invoke('chiudi_tutte_le_cli');
			await update.install();
			const { relaunch } = await import('@tauri-apps/plugin-process');
			await relaunch();
		},
		async applicaAllaChiusura() {
			if (!update) throw new Error(m.shell_aggiornamenti_nessuno_da_installare());
			await invoke('chiudi_tutte_le_cli');
			// L'utente sta chiudendo: l'installatore (modalità `passive`, una barra e basta) NON riapre.
			await update.install({ restartAfterInstall: false });
		}
	};
}

export class Aggiornamenti {
	fase = $state<Fase>('fermo');
	novita = $state<Novita | null>(null);
	errore = $state('');
	/** La riga del registro dell'ultimo errore, per «Vedi i dettagli» (D23). */
	erroreRegistro = $state<number | null>(null);
	/** L'errore è del DOWNLOAD (lo dice l'avviso), non del controllo (silenzioso: rete assente). */
	erroreInScarico = $state(false);
	/** Il download l'ha chiesto l'utente (automatici spenti): l'avviso mostra l'avanzamento. */
	scaricoChiesto = $state(false);
	/** Quando è finito l'ultimo controllo, in ms (per «controllato alle 10:42»). */
	ultimoControllo = $state<number | null>(null);
	/** L'utente ha chiuso l'avviso: resta chiuso fino alla prossima novità. */
	avvisoChiuso = $state(false);
	/** Il motore sa installare alla chiusura (Windows/macOS): l'avviso lo dice, la shell lo aggancia. */
	siApplicaAllaChiusura = $state(false);

	/** Prima di riavviare per l'aggiornamento (la shell ci salva subito le bozze: su Windows
	 *  l'installatore chiude l'app di colpo, senza `pagehide`). `false` = le bozze non si sono salvate:
	 *  «Riavvia adesso» non riavvia e resta pronto; il perché lo dice l'avviso fermo del salvataggio (#391). */
	primaDiRiavviare: (() => Promise<boolean>) | null = null;

	/** Un errore: il messaggio vero resta in `errore` e va nel registro con la frase breve. */
	#sbaglia(frase: string, e: unknown): void {
		this.errore = e instanceof Error ? e.message : String(e);
		const v = this.novita?.versione;
		this.erroreRegistro = registraErrore(
			m.registro_area_aggiornamenti(),
			frase,
			`${this.errore}${v ? `\n${m.shell_aggiornamenti_versione_nuova({ versione: v })}` : ''}`
		);
		this.fase = 'errore';
	}

	#motore: Motore | null = null;
	#timer: ReturnType<typeof setInterval> | null = null;

	constructor(
		private readonly scegliMotore: () => Promise<Motore>,
		private readonly automatici: () => boolean
	) {}

	/** All'avvio: primo controllo subito, poi ogni INTERVALLO_MS. Idempotente. */
	avvia(intervallo = INTERVALLO_MS): void {
		if (this.#timer) return;
		void this.controlla();
		this.#timer = setInterval(() => void this.controlla(), intervallo);
	}

	ferma(): void {
		if (this.#timer) clearInterval(this.#timer);
		this.#timer = null;
	}

	/** Controlla; se c'è una novità e gli automatici sono accesi, la scarica. Mai due insieme. */
	async controlla(): Promise<void> {
		// Pronto o in download: non serve chiedere ancora (si ricomincia al prossimo avvio).
		if (
			this.fase === 'controllo' ||
			this.fase === 'scarico' ||
			this.fase === 'pronto' ||
			this.fase === 'gestito'
		)
			return;
		this.fase = 'controllo';
		this.errore = '';
		this.erroreInScarico = false;
		try {
			this.#motore ??= await this.scegliMotore();
			if (this.#motore.gestitoDalSistema) {
				// Il binario è del sistema (pacman): non si controlla, non si scarica, non si sostituisce.
				this.fase = 'gestito';
				this.ferma();
				return;
			}
			this.siApplicaAllaChiusura = typeof this.#motore.applicaAllaChiusura === 'function';
			const n = await this.#motore.controlla();
			this.ultimoControllo = Date.now();
			if (!n) {
				this.fase = 'aggiornato';
				registra(m.registro_area_aggiornamenti(), m.shell_aggiornamenti_nessuna_nuova());
				return;
			}
			registra(
				m.registro_area_aggiornamenti(),
				m.shell_aggiornamenti_ce({ versione: n.versione }),
				n.note ?? null
			);
			if (n.versione !== this.novita?.versione) this.avvisoChiuso = false;
			this.novita = n;
			this.fase = 'disponibile';
			if (this.automatici()) await this.scarica();
		} catch (e) {
			// Rete assente o manifest mancante: lo si dice nelle impostazioni, non con un avviso.
			this.ultimoControllo = Date.now();
			this.#sbaglia(m.shell_aggiornamenti_controllo_fallito(), e);
		}
	}

	/** `chiesto`: l'ha voluto l'utente (pulsante), non il ciclo automatico. */
	async scarica(chiesto = false): Promise<void> {
		if (!this.#motore || this.fase === 'scarico' || this.fase === 'pronto') return;
		this.fase = 'scarico';
		this.scaricoChiesto = chiesto;
		this.errore = '';
		this.erroreInScarico = false;
		try {
			await this.#motore.scarica();
			this.fase = 'pronto';
			registra(
				m.registro_area_aggiornamenti(),
				m.shell_aggiornamenti_scaricata({ versione: this.novita?.versione ?? '' })
			);
		} catch (e) {
			this.erroreInScarico = true;
			this.#sbaglia(
				m.shell_aggiornamenti_scarico_fallito({ versione: this.novita?.versione ?? '' }),
				e
			);
		}
	}

	/** Alla chiusura dell'app, se c'è una versione pronta: bozze salvate, CLI chiuse, installa. */
	async applicaAllaChiusura(): Promise<void> {
		if (this.fase !== 'pronto' || !this.#motore?.applicaAllaChiusura) return;
		try {
			// L'app si sta chiudendo comunque: se le bozze non si salvano, non installare non le salverebbe.
			await this.primaDiRiavviare?.();
			await this.#motore.applicaAllaChiusura();
		} catch (e) {
			this.#sbaglia(m.shell_aggiornamenti_chiusura_fallita(), e);
		}
	}

	async riavvia(): Promise<void> {
		if (!this.#motore || this.fase !== 'pronto') return;
		try {
			if ((await this.primaDiRiavviare?.()) === false) return;
			await this.#motore.applica();
		} catch (e) {
			this.#sbaglia(m.shell_aggiornamenti_riavvio_fallito(), e);
		}
	}
}

async function motoreDellaPiattaforma(): Promise<Motore> {
	const tauri = await invoke<boolean>('updater_uses_tauri');
	if (tauri) return motoreTauri();
	return motoreLinux(await invoke<boolean>('updater_gestito_dal_sistema'));
}

let istanza: Aggiornamenti | null = null;

/** Lo store dell'app (uno solo: l'avviso e le impostazioni guardano lo stesso). */
export function aggiornamenti(automatici: () => boolean): Aggiornamenti {
	istanza ??= new Aggiornamenti(motoreDellaPiattaforma, automatici);
	return istanza;
}
