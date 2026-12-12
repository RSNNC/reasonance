/**
 * Rilevamento del dev-server locale avviato DALL'AGENTE, a costo ZERO di token.
 *
 * Perché: l'agente avvia un server (`python -m http.server 8000`, `npm run dev`, …) e scrive
 * «Aprila qui: http://localhost:8000» — ma l'anteprima restava all'empty-state e l'URL andava
 * incollato a mano. Qui lo peschiamo dal flusso che GIÀ riceviamo (il comando del tool e il testo
 * dell'assistente): nessuna istruzione nel system prompt, nessun token in più, e funziona con
 * tutte le CLI e con qualunque dev-server, perché OSSERVA invece di CHIEDERE.
 *
 * (Far avviare il server a noi / istruire il modello = prompt-injection & hook: issue dedicata.)
 */

/** URL esplicito su loopback. Cattura anche 0.0.0.0 e l'IPv6, che si raggiungono da loopback. */
const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::(\d{2,5}))?\b/i;

/** Comandi che avviano un server ma NON stampano un URL: se ne ricava la porta. */
const PORT_RES: RegExp[] = [
	/\bhttp\.server\s+(\d{2,5})\b/i, // python -m http.server 8000
	/--port[=\s]+(\d{2,5})\b/i, // vite/next/… --port 5173
	/\bhttp-server\b[^\n]*?\s-p\s+(\d{2,5})\b/i, // http-server -p 8080
	/\bPORT=(\d{2,5})\b/ // PORT=3000 npm start
];

/**
 * Trova un dev-server locale in un testo (comando di un tool o risposta dell'assistente).
 * Ritorna l'URL NORMALIZZATO (`http://127.0.0.1:PORTA`) o `undefined`.
 *
 * ⚠️ Normalizziamo su **127.0.0.1**, MAI su `localhost`: `localhost` risolve sia in `127.0.0.1` sia
 * in `::1`, e con un server legato alla sola IPv4 (`python -m http.server`, il caso più comune) il
 * proxy finiva su `::1` e falliva — «il server dell'anteprima non risponde» pur essendo acceso.
 * Regressione vista nel collaudo 0.0.33. Se il server è invece solo-IPv6, il proxy in Rust ripiega
 * da solo sull'altra famiglia.
 */
export function detectLocalUrl(text: string): string | undefined {
	if (!text) return undefined;

	const m = URL_RE.exec(text);
	if (m) {
		// Senza porta esplicita è la 80: un dev-server lì è implausibile → non agganciamo nulla.
		const port = m[1];
		if (!port) return undefined;
		return `http://127.0.0.1:${port}`;
	}

	for (const re of PORT_RES) {
		const pm = re.exec(text);
		if (pm?.[1]) return `http://127.0.0.1:${pm[1]}`;
	}
	return undefined;
}
