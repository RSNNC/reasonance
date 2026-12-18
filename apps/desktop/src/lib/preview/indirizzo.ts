/**
 * L'indirizzo del sito come lo si legge nel menu «Altro sulla pagina» (#430): senza il protocollo, e se è solo il sito (nessun
 * percorso) senza la barra finale. `http://127.0.0.1:5173/` si legge `127.0.0.1:5173`; un percorso resta com'è.
 */
export function indirizzoCorto(indirizzo: string): string {
	return indirizzo
		.trim()
		.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
		.replace(/^([^/?#]+)\/$/, '$1');
}
