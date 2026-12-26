/**
 * Le chiavi che l'AI chiede (#398): il filo con il lato Rust. Due eventi in arrivo (`chiave-richiesta`, `chiave-chiusa`) e un comando in uscita (`chiave_rispondi`).
 * Chi ascolta è la chat col turno in corso (`TurnoStore.ascolta`): una richiesta è sua se la sessione è la sua. Una richiesta arrivata prima che la sua chat abbia
 * l'id della sessione (la CLI è partita e il turno non ha ancora saputo l'id) aspetta, e si offre di nuovo quando l'id c'è (`riOffri`).
 *
 * **Il valore passa di qui una volta sola**: da `rispondi`, verso il lato Rust, e non resta in nessuna variabile, in nessun registro, in nessun errore.
 */
import { inTauri } from '../transport/cli';
import type { ChiusuraChiave, RichiestaChiave, RispostaChiave } from './chiave';

export interface AscoltatoreDiChiavi {
	/** La richiesta è di questa chat? Se sì la prende (e torna vero). */
	richiesta(r: RichiestaChiave): boolean;
	/** Una richiesta si è chiusa senza la persona. */
	chiusa(c: ChiusuraChiave): void;
}

const ascoltatori = new Set<AscoltatoreDiChiavi>();
/** Le richieste che nessuno ha ancora preso (la loro chat non sa ancora l'id della sessione). */
const inAttesa = new Map<string, RichiestaChiave>();
let partito = false;

function offri(r: RichiestaChiave): void {
	for (const a of ascoltatori)
		if (a.richiesta(r)) {
			inAttesa.delete(r.id);
			return;
		}
	inAttesa.set(r.id, r);
}

/** Da dove arrivano gli eventi: nell'app vera il bus di Tauri; nelle prove, `dentro()` (il computer finto dei test, `__emetti`). */
async function parti(): Promise<void> {
	if (partito || !inTauri()) return;
	partito = true;
	const { listen } = await import('@tauri-apps/api/event');
	await listen<RichiestaChiave>('chiave-richiesta', (e) => offri(e.payload));
	await listen<ChiusuraChiave>('chiave-chiusa', (e) => {
		inAttesa.delete(e.payload.id);
		for (const a of ascoltatori) a.chiusa(e.payload);
	});
}

/** Chi ascolta le richieste di chiavi, finché non chiama la funzione che torna. Riofferisce quelle che aspettavano. */
export function ascoltaLeChiavi(a: AscoltatoreDiChiavi): () => void {
	ascoltatori.add(a);
	// senza il bus di Tauri (una prova con un ponte finto, il browser) non si ascolta niente: non è un errore (si riprova alla prossima chat)
	void parti().catch(() => {
		partito = false;
	});
	for (const r of [...inAttesa.values()]) offri(r);
	return () => {
		ascoltatori.delete(a);
	};
}

/** La sessione di una chat adesso si sa: le richieste che aspettavano si offrono di nuovo. */
export function riOffri(): void {
	for (const r of [...inAttesa.values()]) offri(r);
}

/**
 * La risposta della persona al lato Rust: con `valore` si scrive nel `.env`; senza è «Non ora»; con `fermata` la richiesta si chiude senza risposta.
 * Un errore di scrittura torna come errore e la richiesta **resta aperta**: la carta lo dice e si riprova. L'errore non porta mai il valore.
 */
export async function rispondiAlleChiavi(
	id: string,
	risposta: { valore?: string; fermata?: boolean }
): Promise<RispostaChiave> {
	const { invoke } = await import('@tauri-apps/api/core');
	return invoke<RispostaChiave>('chiave_rispondi', {
		id,
		...(risposta.valore !== undefined ? { valore: risposta.valore } : {}),
		...(risposta.fermata ? { fermata: true } : {})
	});
}
