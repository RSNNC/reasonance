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
/** Le richieste che nessuno ha ancora preso (la loro chat non sa ancora l'id della sessione), con quando sono arrivate. Una chat che non lavora più non le ha. */
const inAttesa = new Map<string, { r: RichiestaChiave; quando: number }>();
/** Quanto una richiesta aspetta che la sua chat sappia l'id: oltre, non è di nessuna chat che lavora. */
const ATTESA_MASSIMA_MS = 30_000;
let partito = false;

/** Una richiesta che la pagina butta va chiusa anche dal lato Rust: se no la CLI aspetta 25 minuti una persona che non c'è. Un errore (la richiesta non c'è più) non conta. */
function chiudiNelLatoRust(id: string): void {
	void rispondiAlleChiavi(id, { fermata: true }).catch(() => undefined);
}

function pulisci(adesso = Date.now()): void {
	for (const [id, x] of inAttesa)
		if (adesso - x.quando > ATTESA_MASSIMA_MS) {
			inAttesa.delete(id);
			chiudiNelLatoRust(id);
		}
}

function offri(r: RichiestaChiave): void {
	// nessuna chat sta lavorando: la richiesta non è di nessuno, e non resta per la prossima (una carta di una chat non compare mai in un'altra)
	if (ascoltatori.size === 0) {
		inAttesa.delete(r.id);
		chiudiNelLatoRust(r.id);
		return;
	}
	for (const a of ascoltatori)
		if (a.richiesta(r)) {
			inAttesa.delete(r.id);
			return;
		}
	if (!inAttesa.has(r.id)) inAttesa.set(r.id, { r, quando: Date.now() });
}

/** Una richiesta arriva dal lato Rust (`chiave-richiesta`): chi ascolta la prende, o aspetta. Le prove la mandano da qui. */
export const richiestaArrivata = (r: RichiestaChiave): void => offri(r);

/** Il lato Rust ha chiuso una richiesta senza la persona (`chiave-chiusa`). */
export function chiusuraArrivata(c: ChiusuraChiave): void {
	inAttesa.delete(c.id);
	for (const a of ascoltatori) a.chiusa(c);
}

/** Da dove arrivano gli eventi: nell'app vera il bus di Tauri; nelle prove, `dentro()` (il computer finto dei test, `__emetti`). */
async function parti(): Promise<void> {
	if (partito || !inTauri()) return;
	partito = true;
	const { listen } = await import('@tauri-apps/api/event');
	await listen<RichiestaChiave>('chiave-richiesta', (e) => richiestaArrivata(e.payload));
	await listen<ChiusuraChiave>('chiave-chiusa', (e) => chiusuraArrivata(e.payload));
}

/** Chi ascolta le richieste di chiavi, finché non chiama la funzione che torna. Riofferisce quelle che aspettavano. */
export function ascoltaLeChiavi(a: AscoltatoreDiChiavi): () => void {
	ascoltatori.add(a);
	// senza il bus di Tauri (una prova con un ponte finto, il browser) non si ascolta niente: non è un errore (si riprova alla prossima chat)
	void parti().catch(() => {
		partito = false;
	});
	pulisci();
	for (const { r } of [...inAttesa.values()]) offri(r);
	return () => {
		ascoltatori.delete(a);
		// l'ultima chat che lavorava se n'è andata: ciò che aspettava non è più di nessuno
		if (ascoltatori.size === 0) {
			const ids = [...inAttesa.keys()];
			inAttesa.clear();
			for (const id of ids) chiudiNelLatoRust(id);
		}
	};
}

/** La sessione di una chat adesso si sa: le richieste che aspettavano si offrono di nuovo. */
export function riOffri(): void {
	pulisci();
	for (const { r } of [...inAttesa.values()]) offri(r);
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
