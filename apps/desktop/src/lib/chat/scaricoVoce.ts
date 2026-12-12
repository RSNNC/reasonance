/**
 * Lo scaricamento del pacchetto voce (#389), senza il disegno: i modelli del pacchetto si scaricano uno dopo l'altro con
 * un avanzamento solo (ogni modello pesa per la sua taglia), e la persona può fermarlo. Fermarlo dice al lato Rust di
 * smettere subito e di togliere il file a metà (`voice_model_download_cancel`); chi scarica riceve «annullato», che non è
 * un errore.
 *
 * Il comando «Annulla» è nel disegno (`.pacchetto__stato`, `comando--discreto`) e in `ImpPacchettoVoce.svelte`; lo scaricamento
 * in corso lo tiene `pacchettoVoceStato.svelte.ts`, che sopravvive alla chiusura delle Impostazioni.
 */

/** Come `models.rs` (`SCARICO_ANNULLATO`): con questa parola finisce uno scaricamento fermato dalla persona. */
export const SCARICO_ANNULLATO = 'annullato';

export type EsitoScarico = 'ok' | 'annullato';

/** Quante volte, e ogni quanto, «Annulla» riprova se il lato Rust dice «niente da fermare» e lo scaricamento non è finito. */
const RIPROVE_ANNULLA = 20;
const PAUSA_RIPROVA_MS = 100;

export interface ScaricoPacchetto {
	/** Si risolve quando tutti i modelli sono scaricati o lo scaricamento è stato fermato; rifiuta con l'errore vero. */
	fine: Promise<EsitoScarico>;
	/** Ferma lo scaricamento (anche se dal server non arriva niente). Senza uno scaricamento in corso non fa niente. */
	annulla: () => Promise<void>;
}

/** Ciò che serve da Tauri: iniettabile, così la prova non ha bisogno dell'app vera. */
export interface PonteScarico {
	invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
	nuovoCanale: (suProgresso: (p: { received: number; total: number }) => void) => unknown;
}

export async function ponteTauri(): Promise<PonteScarico> {
	const { invoke, Channel } = await import('@tauri-apps/api/core');
	return {
		invoke: (cmd, args) => invoke(cmd, args),
		nuovoCanale: (suProgresso) => {
			const canale = new Channel<{ received: number; total: number }>();
			canale.onmessage = suProgresso;
			return canale;
		}
	};
}

const eAnnullato = (e: unknown): boolean =>
	e === SCARICO_ANNULLATO || (e instanceof Error && e.message === SCARICO_ANNULLATO);

/**
 * Scarica `modelli` (gli id da scaricare, nell'ordine). `taglie` dice quanto pesa ciascuno; `suAvanzamento` riceve la
 * percentuale di tutto il pacchetto, da 0 a 100.
 */
export function scaricaPacchetto(
	ponte: PonteScarico,
	modelli: readonly string[],
	taglie: Readonly<Record<string, number>>,
	suAvanzamento: (percento: number) => void
): ScaricoPacchetto {
	let fermato = false;
	let finito = false;
	const totale = modelli.reduce((n, id) => n + (taglie[id] ?? 0), 0);

	const fine = (async (): Promise<EsitoScarico> => {
		let fatto = 0;
		try {
			for (const id of modelli) {
				if (fermato) return 'annullato';
				const canale = ponte.nuovoCanale((p) => {
					suAvanzamento(totale ? Math.round(((fatto + p.received) / totale) * 100) : 0);
				});
				try {
					await ponte.invoke('voice_model_download', { id, onProgress: canale });
				} catch (e) {
					if (eAnnullato(e)) return 'annullato';
					throw e;
				}
				fatto += taglie[id] ?? 0;
			}
			return fermato ? 'annullato' : 'ok';
		} finally {
			finito = true;
		}
	})();

	return {
		fine,
		annulla: async () => {
			if (finito || fermato) return;
			// prima il segno: se il modello successivo sta per partire, non parte
			fermato = true;
			// Un clic subito dopo «Scarica» può arrivare al lato Rust prima dello scaricamento (i due comandi sono due
			// messaggi e il secondo può registrarsi dopo): «niente da fermare» mentre non è ancora finito vuol dire
			// riprovare fra poco, o lo scaricamento partirebbe lo stesso.
			try {
				for (let tentativo = 0; ; tentativo++) {
					const eraInCorso = await ponte.invoke('voice_model_download_cancel');
					if (eraInCorso !== false || finito || tentativo >= RIPROVE_ANNULLA) return;
					await new Promise((r) => setTimeout(r, PAUSA_RIPROVA_MS));
					if (finito) return;
				}
			} catch (e) {
				// il lato Rust non ha fermato niente: lo scaricamento va avanti, e finirà com'è (non «annullato»)
				fermato = false;
				throw e;
			}
		}
	};
}
