// Gli strumenti dell'anteprima OFFERTI davvero al modello, letti nella richiesta che la CLI gli manda (#262).
//
// Le prove dell'app vera (`specs/istruzioni.e2e.js`) fanno parlare ogni CLI con un finto server che registra il corpo
// delle richieste, e da lì leggono se i `browser_*` di Reasonance ci sono. Ogni CLI li presenta a modo suo, e il modo
// cambia quando il fornitore la aggiorna: per questo il controllo sta qui, in un posto che si prova da solo
// (`tools/strumenti-offerti.test.mjs`, dentro `pnpm collauda`) con le richieste vere di ciascuna versione.
//
// Il caso che l'ha reso necessario (28/11/2026): Antigravity 1.5.18 «non offriva più» gli strumenti, ma li offriva eccome:
// il controllo cercava `call_mcp_tool` nel testo del prompt di sistema, e dalla 1.5.18 (provato anche sulla 1.5.23)
// agy lo dichiara fra gli strumenti della richiesta (`tools[].functionDeclarations`), e nel prompt elenca il server e i
// suoi strumenti nel blocco `<mcp_servers>` come «Lazy» (si caricano alla chiamata). Lo strumento arrivava, la chiamata
// arrivava al nostro server (la prova `PROVA-STRUMENTO` era verde), il controllo guardava nel posto sbagliato.

/** Il testo di sistema di una richiesta Gemini (come lo manda agy). */
export const testoDiSistemaGemini = (b) =>
	(b.systemInstruction?.parts ?? []).map((p) => p.text ?? '').join('\n');

/** I nomi degli strumenti che una richiesta Gemini dichiara al modello (`tools[].functionDeclarations`). */
export const strumentiDichiaratiGemini = (b) =>
	(b.tools ?? []).flatMap((t) => t.functionDeclarations ?? []).map((f) => f.name);

/** I blocchi `<tools>` che Codex scrive nei messaggi per lo sviluppatore (i modelli in «code mode»). */
export const blocchiStrumentiCodex = (b) =>
	(b.input ?? [])
		.filter((m) => m.role === 'developer')
		.flatMap((m) => (Array.isArray(m.content) ? m.content : []))
		.map((p) => p.text ?? '')
		.filter((t) => t.startsWith('<tools>'));

/** Il server dell'anteprima come agy lo chiama: il nome del plugin, un trattino basso, il nome del server. */
const SERVER_DI_AGY = 'reasonance_reasonance-browser';

/**
 * Per ciascuna CLI: la richiesta (il corpo JSON letto dal finto server) offre gli strumenti dell'anteprima?
 * Si cerca dove la CLI li mette e con un nome che il nostro testo non contiene; Claude e Qwen li differiscono («tool
 * search»): l'elenco sta nei messaggi, col nome `mcp__<server>__…`.
 */
export const STRUMENTI = {
	claude: (b) =>
		JSON.stringify([b.tools ?? [], b.messages ?? []]).includes(
			'mcp__reasonance-browser__browser_snapshot'
		),
	// Codex: fra gli strumenti della richiesta (`tools`), o, coi modelli in «code mode» (`tool_mode: code_mode_only`, come
	// gpt-6.3-astra, il primo dell'elenco che «Automatico» passa), nel blocco `<tools>` dei messaggi per lo sviluppatore, dove
	// il server è un namespace differito (`- mcp__reasonance_browser`, con la sua descrizione se il server la dà) e la richiesta
	// non ha `tools` (22/12/2026, giro intero della 2.3.0).
	codex: (b) =>
		JSON.stringify(b.tools ?? []).includes('browser_snapshot') ||
		blocchiStrumentiCodex(b).some((t) => /^- mcp__reasonance_browser(:|$)/m.test(t)),
	qwen: (b) =>
		JSON.stringify([b.tools ?? [], b.messages ?? []]).includes(
			'mcp__reasonance-browser__browser_snapshot'
		),
	opencode: (b) => JSON.stringify(b.tools ?? []).includes('browser_snapshot'),
	// Antigravity: tre cose insieme. Il server del plugin elencato nel prompt con `browser_snapshot` dopo il suo nome (dalla
	// 1.5.18 sotto «Lazy:» nel blocco `<mcp_servers>`), e `call_mcp_tool`, che è la porta per chiamarlo, dichiarato fra gli
	// strumenti della richiesta (prima della 1.5.18 stava scritto nel testo del prompt: si accetta anche lì).
	antigravity: (b) => {
		const testo = testoDiSistemaGemini(b);
		const dopoIlServer = testo.split(SERVER_DI_AGY)[1] ?? '';
		const laPorta =
			strumentiDichiaratiGemini(b).includes('call_mcp_tool') || testo.includes('call_mcp_tool');
		return dopoIlServer.includes('browser_snapshot') && laPorta;
	}
};
