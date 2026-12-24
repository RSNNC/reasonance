/**
 * Lo stato dell'interfaccia condiviso fra i pezzi della finestra: chi lavora adesso, la colonna,
 * le Impostazioni, il file da mostrare nel Codice. Le scelte che durano (il modo del palco, se è aperto) restano in
 * `preferences`; qui solo ciò che vive finché l'app è aperta.
 */
import type { Snippet } from 'svelte';
import { preferences, type PanelTab } from '../preferences.svelte';
import { cheFaUnContenutoNuovo } from './colonne';
import type { UiMessage } from '../chat/types';
import type { CambioInStoria } from '../chat/lavoro';
import type { IdentitaAi } from '../transport/ai';
import type { CliId } from '../transport/cli';
import type { ApiProviderId } from '../preferences.svelte';
import type { Piano } from '../file/ripristino.svelte';
import { m } from '../paraglide/messages.js';

/**
 * Le sei sezioni (la sesta è il registro, D23, `percorso-v1.5.1`), più «chiave»: la pagina di una chiave API, dentro «La
 * tua AI» (design system, `#imp-chiave`).
 */
export type SezioneImpostazioni =
	'ai' | 'chiave' | 'progetti' | 'aspetto' | 'voce' | 'aggiornamenti' | 'registro';

/** I modi del palco con il nome del sistema (§7, «Modi del lavoro»). L'Attività per ultima: ripete i passi che ogni
 *  risposta mostra già, e serve soprattutto a chi vuole i comandi esatti (il proprietario, 05/11/2026, scelta A). */
export const MODI: { valore: PanelTab; nome: string }[] = [
	{
		valore: 'preview',
		get nome() {
			return m.lavoro_modo_anteprima();
		}
	},
	{
		valore: 'code',
		get nome() {
			return m.lavoro_modo_codice();
		}
	},
	{
		valore: 'activity',
		get nome() {
			return m.lavoro_modo_attivita();
		}
	}
];

/** Il comando in fondo a «Collega» quando la CLI è collegata, e la frase che lo precede. */
export interface CollegaPoi {
	nome: string;
	frase: string;
	fa: () => void;
}

class StatoInterfaccia {
	/** L'agente della chat aperta sta lavorando: il risonatore respira, il punto della chat diventa fosforo. */
	agenteLavora = $state(false);
	/** Chi lavora nella chat aperta (il piede della colonna); lo scrive la conversazione. */
	ai = $state<IdentitaAi | null>(null);
	/** L'AI che ha lavorato davvero (l'ultima risposta): con un'altra AI scelta e nessuna risposta ancora, non è `ai`. Il riquadro della pagina dice «X ha lavorato sui file». */
	aiDelLavoro = $state<IdentitaAi | null>(null);
	/**
	 * Le Impostazioni aperte, e su quale sezione; `diretta`: chiesta una sezione precisa. `chiave`: nella pagina della
	 * chiave, il fornitore di una chiave già salvata (senza: «Aggiungi una chiave»).
	 */
	impostazioni = $state<{
		aperta: boolean;
		sezione: SezioneImpostazioni;
		diretta?: boolean;
		chiave?: ApiProviderId | undefined;
		/**
		 * Aperte da «Vedi i dettagli» dentro un'altra finestra (Collega): stanno sopra di lei, e chiudendole si torna lì
		 * (design system, `#collega-dettagli`, `data-sopra`). Cresce a ogni apertura così.
		 */
		sopra?: number | undefined;
		/**
		 * Dov'erano le Impostazioni quando il registro è salito sopra Collega con loro già aperte sotto (#392, `percorso-v1.8.17`):
		 * chiudendo il registro non si chiudono, tornano sotto Collega alla sezione di prima. Senza, chiudere le chiude.
		 */
		dietro?: { sezione: SezioneImpostazioni; chiave?: ApiProviderId | undefined } | undefined;
	}>({
		aperta: false,
		sezione: 'ai'
	});
	/** Il telefono (stretto, o girato): la colonna è un cassetto, il palco e le Impostazioni a tutto schermo. */
	stretta = $state(false);
	/**
	 * La casa col progetto (#426) è quella che si vede: la chat vuota ha la sua cartella e a destra c'è il risultato. Lo scrive la
	 * conversazione e segue la logica (`Finestra.primaDomanda`) tranne nei passaggi, dove aspetta che finisca l'uscita di ciò che
	 * se ne va: il risultato resta disegnato mentre sfuma, e le tessere dei progetti mentre sfumano.
	 */
	primaVista = $state(false);
	/** Il file da mostrare nel Codice (percorso assoluto o relativo alla cartella del progetto) e la riga citata. */
	fileScelto = $state<{ percorso: string; riga?: number | undefined } | null>(null);
	/** I messaggi della chat aperta, vivi (li scrive la conversazione): l'Attività li racconta mentre arrivano. */
	messaggi = $state<UiMessage[]>([]);
	/**
	 * Tornare a prima di una risposta, o annullare un ritorno, dalla storia della chat (#381): li scrive la conversazione,
	 * che ha la conferma e i file; `null` senza una conversazione aperta.
	 */
	// `$state.raw`: sono funzioni, non dati da osservare dentro; e chi l'ha messo lo deve riconoscere per toglierlo
	// (`ui.ritorno === comandi`): con `$state` diventava un proxy, il confronto era sempre falso (Svelte lo segnala con
	// `state_proxy_equality_mismatch`) e il comando della chat lasciata restava lì
	ritorno = $state.raw<{
		torna: (id: string) => void;
		annulla: (id: string, k: number, da?: 'chat' | 'storia') => void;
		/** La domanda di «Annulla il ritorno» (dentro la riga): «Annulla il ritorno» che conferma, e «Lascia così». */
		confermaAnnullo: () => void;
		lasciaStareAnnullo: () => void;
	} | null>(null);
	/**
	 * Il cambio di chi risponde che comincia con la domanda `i` (un altro modello, un'altra AI, un altro account: #345), detto come lo dice la riga della chat: la
	 * storia ne fa una voce. Lo scrive la conversazione, che ha i nomi; `null` senza una conversazione aperta.
	 */
	cambio = $state.raw<((i: number) => CambioInStoria | null) | null>(null);
	/**
	 * La domanda aperta dentro la riga di un ritorno che annullare butterebbe via altro lavoro (#392): di quale ritorno
	 * (`id` della risposta, `k`), con che cosa tornerebbe. La scrive la conversazione, che ha i nomi; la leggono la sua riga e
	 * la riga della storia. `null` quando non c'è.
	 */
	annulloAperto = $state.raw<{
		id: string;
		k: number;
		alle: number;
		piano: Piano | null;
		errore: string;
		dopo: number;
		cartella: string;
		ai: string;
		/** La riga da cui si è chiesto: la domanda ci prende il fuoco (c'è anche nell'altra, se si vede). */
		da: 'chat' | 'storia';
	} | null>(null);
	/** La risposta il cui turno l'Attività deve mostrare quando si apre («Tutte le azioni nell'Attività», #381). */
	attivitaVerso = $state<string | null>(null);
	/** Cresce a ogni cambio di colonne (palco, colonna delle chat): la domanda fa il passo breve con la conversazione. */
	colonne = $state(0);
	/**
	 * Il risultato è nascosto e c'è qualcosa di nuovo da guardare (#418): il segno sul comando «La pagina». Il risultato
	 * non si riapre da sé; la persona lo apre quando vuole, e il segno si toglie.
	 */
	novitaRisultato = $state(false);
	/**
	 * La logica chiede di riaprire il risultato nascosto (la persona ha chiesto di vedere un file o la pagina): cresce a ogni
	 * richiesta, la finestra lo vede e lo riapre col suo movimento (`aspetto/colonne.svelte.ts`).
	 */
	richiestaRisultato = $state(0);

	/**
	 * Un contenuto nuovo per il risultato, che la persona non ha chiesto (la pagina pronta, un file cambiato dall'AI): dice
	 * che cosa fare (`cheFaUnContenutoNuovo`) e, col risultato nascosto, accende il segno senza riaprire niente.
	 */
	contenutoNuovoPerIlRisultato(): 'apri' | 'novita' | 'niente' {
		const che = cheFaUnContenutoNuovo({
			nascosto: preferences.risultatoNascosto,
			stretta: this.stretta
		});
		if (che === 'novita') this.novitaRisultato = true;
		return che;
	}
	/** La persona ha chiesto di vedere qualcosa nel risultato: se è nascosto (al computer) si riapre. */
	chiediRisultato(): void {
		if (!this.stretta && preferences.risultatoNascosto) this.richiestaRisultato++;
	}
	/**
	 * Il cancello d'avvio è sopra (il primo avvio, o le sonde in corso): dietro non si tocca niente, tranne la barra del
	 * titolo con i comandi della finestra (prima era spenta anche lei: al primo avvio Chiudi non rispondeva).
	 */
	cancello = $state(false);
	/**
	 * Il primo avvio, quando il cancello è sopra: lo disegna la finestra al posto del suo corpo (design system,
	 * `.primo` dentro `.app`), così resta la barra in alto e dietro non si vede la casa. Lo mette il cancello.
	 */
	primoAvvio = $state.raw<Snippet | null>(null);
	/** La finestra «Collega» (#200): la CLI che si sta collegando, `null` = chiusa. Una sola per tutta l'app. */
	collega = $state<CliId | null>(null);
	/**
	 * Che cosa offre «Collega» a collegamento fatto, secondo da dove si è aperta (design system, `percorso-v1.3`): dal
	 * primo avvio «Usa Claude», dalla scheda d'errore «Riprova la stessa domanda»; senza, «Fatto». `$state.raw`: è una
	 * funzione, non un dato da osservare dentro.
	 */
	collegaPoi = $state.raw<CollegaPoi | null>(null);

	/**
	 * L'account aggiunto che «Collega» sta collegando (#373, l'id), `null` = l'accesso di sempre. Sta accanto a `collega`:
	 * la finestra è una sola e il percorso è lo stesso per ogni CLI e per ogni account (D24).
	 */
	collegaAccount = $state<string | null>(null);
	/**
	 * L'account l'ha appena creato «Aggiungi un account» (P19): Collega usa le parole di un account nuovo, e se si chiude senza
	 * finire l'account non resta in elenco. Un account che c'è già (accesso perso, «Collega» di una riga) si ricollega con
	 * parole che lo nominano.
	 */
	collegaNuovo = $state(false);

	/**
	 * Collega deve risalire in cima alle altre finestre (cresce a ogni richiesta): chiuso il registro che stava sopra di lei con
	 * le Impostazioni sotto, le Impostazioni tornano sotto Collega e lei si rialza, senza entrare di nuovo (#392).
	 */
	collegaRialza = $state(0);

	apriCollega(
		cli: CliId,
		poi: CollegaPoi | null = null,
		account?: string | null,
		{ nuovo = false }: { nuovo?: boolean } = {}
	): void {
		this.collegaPoi = poi;
		this.collegaAccount = account ?? null;
		this.collegaNuovo = nuovo && !!account;
		this.collega = cli;
	}

	/**
	 * La riga del registro da mostrare aperta, con il fuoco sopra («Vedi i dettagli» di un errore, D23); la legge la
	 * sezione del registro, che poi la rimette a `null`.
	 */
	registroVerso = $state<number | null>(null);

	/**
	 * «Vedi i dettagli»: le Impostazioni sul registro, con la riga `id` aperta. Da dentro un'altra finestra modale
	 * (Collega) si aprono sopra di lei; chiudendole il fuoco torna a «Vedi i dettagli».
	 */
	apriRegistro(id: number | null, { sopra = false }: { sopra?: boolean } = {}): void {
		const sopraUnAltra = sopra || this.collega !== null;
		this.registroVerso = id;
		// le Impostazioni già aperte sotto Collega: si ricorda dov'erano, e chiudendo il registro si torna lì (#392); se il
		// registro era già salito sopra, quello che si ricordava resta
		const dietro =
			this.collega !== null && this.impostazioni.aperta && this.impostazioni.sopra === undefined
				? { sezione: this.impostazioni.sezione, chiave: this.impostazioni.chiave }
				: this.impostazioni.dietro;
		this.impostazioni = {
			aperta: true,
			sezione: 'registro',
			diretta: true,
			sopra: sopraUnAltra ? (this.impostazioni.sopra ?? 0) + 1 : undefined,
			dietro: sopraUnAltra ? dietro : undefined
		};
	}

	apriImpostazioni(sezione?: SezioneImpostazioni, chiave?: ApiProviderId): void {
		this.impostazioni = {
			aperta: true,
			sezione: sezione ?? this.impostazioni.sezione,
			diretta: sezione !== undefined,
			chiave
		};
	}
}

export const ui = new StatoInterfaccia();
