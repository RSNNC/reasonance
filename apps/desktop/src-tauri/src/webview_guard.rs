//! Difesa in profondità sull'IPC: i comandi che toccano segreti, filesystem, spawn dell'agente o
//! sostituzione del binario devono essere invocabili SOLO dalla UI dell'app (webview `main`), mai
//! da una webview che carica contenuto di terze parti — l'Anteprima (`preview` / `preview-detached`)
//! carica il sito dell'utente.
//!
//! Perché serve, se Tauri già protegge: Tauri v2 nega l'IPC al contenuto **remoto** a meno che una
//! capability con `remote.urls` non lo abiliti — e noi NON la concediamo, quindi oggi la preview non
//! raggiunge alcun comando. Ma gli app-command sono "consentiti a tutte le finestre per default": la
//! sola barriera è quel default globale. Questa guardia rende la protezione **esplicita e locale**:
//! se un domani si aggiungesse una capability `remote` (anche per errore, o troppo larga), i comandi
//! sensibili resterebbero comunque blindati alla webview principale.

/// Etichetta della webview della UI dell'app. La finestra principale non imposta `label` in
/// `tauri.conf.json`, quindi Tauri usa `"main"` — coerente con `capabilities/default.json`
/// (`"windows": ["main"]`), che è la prova che l'etichetta effettiva è proprio questa.
const MAIN_WEBVIEW: &str = "main";

/// Ok solo se la chiamata arriva dalla webview principale; altrimenti errore (il comando NON esegue).
pub(crate) fn ensure_main(webview: &tauri::Webview) -> Result<(), String> {
	if webview.label() == MAIN_WEBVIEW {
		Ok(())
	} else {
		Err("comando non consentito da questa webview".into())
	}
}
