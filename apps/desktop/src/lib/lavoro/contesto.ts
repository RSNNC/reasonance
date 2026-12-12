/**
 * Dove eri (#287): ricaricando l'app, o riaprendola dopo un aggiornamento o un crash, la persona ritrova la chat in cui
 * era e la pagina che guardava. Qui stanno solo le due cose che non sono già altrove: la chat aperta e la cartella che
 * mostrava il risultato (la scheda del risultato è in `preferences`, con la sua chiave). In `localStorage` come le
 * preferenze: è poco, serve all'avvio e un valore che non c'è più (una chat eliminata, una cartella spostata) non rompe
 * niente, si torna puliti.
 *
 * Un sito acceso dall'agente o dal progetto non si ricorda: lo ritrova da sé la ricerca per cartella di
 * `Finestra.#cercaServer`, che sa se è ancora acceso. Si ricorda la cartella servita dai file, che non ha nessun
 * server da ritrovare.
 */
const CHIAVE_CHAT = 'reasonance-ultima-chat';
const CHIAVE_PAGINA = 'reasonance-ultima-pagina';

/** La cartella mostrata nel risultato, e di quale chat. */
export interface PaginaRicordata {
	chat: string;
	/** Il percorso della cartella servita. */
	path: string;
	/** Il nome con cui l'anteprima la chiama. */
	label: string;
}

function leggi(chiave: string): string | null {
	if (typeof localStorage === 'undefined') return null;
	try {
		return localStorage.getItem(chiave);
	} catch {
		return null;
	}
}

function scrivi(chiave: string, valore: string | null): void {
	if (typeof localStorage === 'undefined') return;
	try {
		if (valore === null) localStorage.removeItem(chiave);
		else localStorage.setItem(chiave, valore);
	} catch {
		/* storage non disponibile: si resta com'era */
	}
}

/** L'id dell'ultima chat aperta, se la si ricorda. */
export function ultimaChat(): string | null {
	return leggi(CHIAVE_CHAT) || null;
}

export function ricordaChat(id: string | null): void {
	scrivi(CHIAVE_CHAT, id);
}

/** La cartella che il risultato mostrava, se la si ricorda e la forma è giusta. */
export function ultimaPagina(): PaginaRicordata | null {
	const grezzo = leggi(CHIAVE_PAGINA);
	if (!grezzo) return null;
	try {
		const v: unknown = JSON.parse(grezzo);
		if (
			v &&
			typeof v === 'object' &&
			typeof (v as PaginaRicordata).chat === 'string' &&
			typeof (v as PaginaRicordata).path === 'string' &&
			typeof (v as PaginaRicordata).label === 'string'
		)
			return v as PaginaRicordata;
	} catch {
		/* un valore guasto è come nessun valore */
	}
	return null;
}

export function ricordaPagina(pagina: PaginaRicordata | null): void {
	scrivi(CHIAVE_PAGINA, pagina ? JSON.stringify(pagina) : null);
}
