import { apriNelBrowser } from '../chat/markdown';
import { apriPercorso, type NelCodice } from '../file/apri';
import { dalTesto } from '../file/nelTesto';
import { percorsoDaLink } from '../file/percorsi';

/** Per i link ai file (#376): la cartella del progetto, la cartella del testo, e come aprire nel Codice. */
export interface OpzioniLink {
	base: string | undefined;
	relativoA?: string | undefined;
	nelCodice?: NelCodice | undefined;
	/** Dove si apre un sito di questo computer (#425); senza, anche lui va al browser del sistema. */
	nelSito?: ((indirizzo: string) => void) | undefined;
}

/**
 * Un indirizzo di un sito di questo computer, con la sua porta (`http://localhost:8765/`, `127.0.0.1`, `[::1]`, `0.0.0.0`): è
 * il sito che l'agente o la persona hanno acceso nel progetto, e si guarda nell'anteprima (#425). Senza porta (la 80) no: un
 * sito del progetto lì è improbabile, come per l'annuso (`preview/detectServer.ts`).
 */
export function sitoDelComputer(href: string): boolean {
	let u: URL;
	try {
		u = new URL(href);
	} catch {
		return false;
	}
	if (!/^https?:$/.test(u.protocol) || !u.port) return false;
	const host = u.hostname.toLowerCase();
	return (
		host === 'localhost' ||
		/^127\.\d+\.\d+\.\d+$/.test(host) ||
		host === '[::1]' ||
		host === '0.0.0.0'
	);
}

/**
 * I link dentro un testo reso (le risposte, un README): un indirizzo web si apre nel browser di sistema, mai nella
 * finestra dell'app, tranne un sito di questo computer, che si guarda nell'anteprima se chi usa il link lo permette (#425); un file del progetto si apre dove va aperto (#376: nel Codice, o col programma del computer), e ciò
 * che non si apre lo dice un avviso. Un'azione invece di un `onclick` sul contenitore: il contenitore non è un
 * controllo, i link sì (e l'Invio da tastiera su un link passa comunque di qui).
 */
export function linkFuori(nodo: HTMLElement, opzioni?: OpzioniLink) {
	let o = opzioni;
	const clic = (e: MouseEvent) => {
		const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
		if (!a) return;
		e.preventDefault();
		// un percorso diventato link da `fileNelTesto`: già relativo alla cartella del progetto
		if (a.dataset.rel != null) {
			if (o?.base && o.nelCodice) {
				const riga = Number(a.dataset.riga) || undefined;
				void apriPercorso(o.base, { percorso: a.dataset.rel, riga }, o.nelCodice);
			}
			return;
		}
		const href = a.getAttribute('href') ?? a.href;
		if (o?.nelSito && sitoDelComputer(href)) {
			o.nelSito(href);
			return;
		}
		if (/^(https?:|mailto:)/i.test(href)) {
			void apriNelBrowser(href);
			return;
		}
		const p = percorsoDaLink(href);
		if (!p || !o?.base || !o.nelCodice) return;
		void apriPercorso(
			o.base,
			{ percorso: dalTesto(p.percorso, o.relativoA), riga: p.riga },
			o.nelCodice
		);
	};
	nodo.addEventListener('click', clic);
	return {
		update: (nuove?: OpzioniLink) => (o = nuove),
		destroy: () => nodo.removeEventListener('click', clic)
	};
}
