/**
 * Lo scaricamento del pacchetto voce in corso (#389), fuori dall'interfaccia: le Impostazioni si chiudono e il pannello
 * cambia (`{#key}`), ma lo scaricamento continua dal lato Rust. Se lo stato stesse nel pannello, chi torna vedrebbe di
 * nuovo «Scarica» e, premendolo, «lo scaricamento di questo modello è già in corso»; e «Annulla» non si troverebbe più.
 * Qui lo stato sta in un posto solo: il pannello lo legge quando si apre, e le frasi per il lettore di schermo si dicono
 * da qui, anche a Impostazioni chiuse.
 */
import { annuncia } from '../annunci.svelte';
import { m } from '../paraglide/messages.js';
import { registraErrore } from '../registro.svelte';
import {
	ponteTauri,
	scaricaPacchetto,
	type PonteScarico,
	type ScaricoPacchetto
} from './scaricoVoce';

export interface Risultato {
	esito: 'ok' | 'annullato' | 'errore';
	/** Il testo da mostrare (vuoto se non c'è niente da dire: fermato dalla persona). */
	testo: string;
	/** Un pannello l'ha già mostrato: tornando un'altra volta non si rimostra (un errore vecchio, senza il suo perché). */
	visto: boolean;
	/** Solo per l'errore: la riga del Registro col perché vero, che «Vedi i dettagli» apre (D23). */
	registro?: number;
}

export const scaricoVoce = $state({
	occupato: false,
	/** In percento, da 0 a 100. */
	avanzamento: 0,
	/** Quanti byte c'erano da scaricare quando è partito. */
	daScaricare: 0,
	/** Come è finito l'ultimo, finché la persona non ne avvia un altro. */
	risultato: null as Risultato | null,
	/** Cresce a ogni fine: chi mostra l'elenco dei modelli lo rilegge. */
	finiti: 0
});

let corrente: ScaricoPacchetto | undefined;
/** «Annulla» premuto prima che lo scaricamento fosse in mano: si ferma appena parte. */
let daFermare = false;

const messaggio = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Scarica i modelli mancanti, uno dopo l'altro. Non rifiuta mai: l'esito sta in `scaricoVoce.risultato`. */
export async function scaricaIlPacchetto(
	modelli: readonly string[],
	taglie: Readonly<Record<string, number>>,
	daScaricare: number,
	/** Dove si prende il ponte verso Tauri (un `import()` che a macchina carica dura): iniettabile, le prove ne danno uno finto. */
	ottieniPonte: () => Promise<PonteScarico> = ponteTauri
): Promise<Risultato> {
	if (scaricoVoce.occupato)
		return scaricoVoce.risultato ?? { esito: 'errore', testo: '', visto: true };
	scaricoVoce.occupato = true;
	scaricoVoce.avanzamento = 0;
	scaricoVoce.daScaricare = daScaricare;
	scaricoVoce.risultato = null;
	daFermare = false;
	let risultato: Risultato;
	try {
		corrente = scaricaPacchetto(await ottieniPonte(), modelli, taglie, (p) => {
			scaricoVoce.avanzamento = p;
		});
		if (daFermare) void corrente.annulla().catch(() => {});
		risultato =
			(await corrente.fine) === 'annullato'
				? { esito: 'annullato', testo: '', visto: false }
				: {
						esito: 'ok',
						testo: m.impostazioni_pacchetto_installato(),
						visto: false
					};
	} catch (e) {
		// D23: nella finestra la frase breve; l'errore vero (il codice del server, il messaggio della libreria) sta nel registro,
		// e «Vedi i dettagli» (revisione estetica, d12) apre quella riga
		const registro = registraErrore(
			m.registro_area_voce(),
			m.impostazioni_pacchetto_errore_registro(),
			messaggio(e)
		);
		risultato = {
			esito: 'errore',
			testo: m.impostazioni_pacchetto_non_scaricata(),
			visto: false,
			registro
		};
	} finally {
		corrente = undefined;
		daFermare = false;
	}
	annuncia(
		risultato.esito === 'ok'
			? m.impostazioni_pacchetto_pronto()
			: risultato.esito === 'annullato'
				? m.impostazioni_pacchetto_annullato()
				: risultato.testo
	);
	scaricoVoce.risultato = risultato;
	scaricoVoce.occupato = false;
	scaricoVoce.finiti++;
	return risultato;
}

/** «Annulla»: ferma lo scaricamento (e toglie il file a metà). Rifiuta se il lato Rust non risponde: lo scaricamento va avanti. */
export async function annullaLoScaricamento(): Promise<void> {
	if (!scaricoVoce.occupato) return;
	if (!corrente) {
		daFermare = true;
		return;
	}
	await corrente.annulla();
}
