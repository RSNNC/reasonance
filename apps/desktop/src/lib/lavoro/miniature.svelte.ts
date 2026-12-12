/**
 * Le miniature dei progetti (la home, «I tuoi progetti»): una foto dell'anteprima vera, presa quando la si guarda
 * nell'app (`pilot_capture`), una per cartella. Restano sul computer (localStorage), al massimo otto, le più recenti.
 * Senza foto la tessera si disegna da sola con la tinta e le chat del progetto: mai un sito finto.
 */
const CHIAVE = 'reasonance.miniature';
const MASSIMO = 8;

interface Miniatura {
	png: string;
	quando: number;
}

function leggi(): Record<string, Miniatura> {
	try {
		const grezzo = localStorage.getItem(CHIAVE);
		const v: unknown = grezzo ? JSON.parse(grezzo) : {};
		return v && typeof v === 'object' ? (v as Record<string, Miniatura>) : {};
	} catch {
		return {};
	}
}

class Miniature {
	tutte = $state<Record<string, Miniatura>>(leggi());

	di(cartella: string): string | undefined {
		const m = this.tutte[cartella];
		return m ? `data:image/png;base64,${m.png}` : undefined;
	}

	salva(cartella: string, png: string): void {
		const nuove = { ...this.tutte, [cartella]: { png, quando: Date.now() } };
		const tenute = Object.entries(nuove)
			.sort((a, b) => b[1].quando - a[1].quando)
			.slice(0, MASSIMO);
		this.tutte = Object.fromEntries(tenute);
		try {
			localStorage.setItem(CHIAVE, JSON.stringify(this.tutte));
		} catch {
			/* spazio finito: la foto resta finché l'app è aperta */
		}
	}
}

export const miniature = new Miniature();
