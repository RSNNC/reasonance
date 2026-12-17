//! «Apri il collegamento in una nuova finestra» (#429, 17/12/2026). WebKit lo offre nel menu del tasto destro su ogni link, e
//! una pagina lo chiede con `window.open` o `target="_blank"`: senza un gancio la richiesta cadeva in silenzio. Qui non si apre
//! mai una finestra di WebKit (sarebbe una finestra senza la nostra barra e senza i nostri permessi): l'indirizzo va alla
//! finestra principale, che decide come per i link delle risposte (`file/link.ts`): un sito di questo computer «In una
//! finestra» (la pagina staccata dell'anteprima), il resto al browser del sistema.

use tauri::{AppHandle, Emitter, Url};

/// L'evento che porta l'indirizzo alla finestra principale (`lavoro/finestra.svelte.ts`).
pub const EVENTO: &str = "finestra-nuova-chiesta";

/// Solo gli indirizzi che si possono aprire: una pagina web. Il resto (`javascript:`, `file:`, `data:`, `blob:`) no.
pub fn si_apre(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

/// Il gancio di ogni finestra con una pagina: la richiesta passa alla finestra principale, e WebKit non apre niente.
pub fn chiesta<R: tauri::Runtime>(app: &AppHandle<R>, url: Url) -> tauri::webview::NewWindowResponse<R> {
    if si_apre(&url) {
        let _ = app.emit_to("main", EVENTO, url.as_str());
    }
    tauri::webview::NewWindowResponse::Deny
}

#[cfg(test)]
mod tests {
    use super::si_apre;

    #[test]
    fn solo_le_pagine_web_passano() {
        for u in ["http://127.0.0.1:43210/orari.html", "https://reasonance.build/"] {
            assert!(si_apre(&u.parse().unwrap()), "{u}");
        }
        for u in ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,ciao", "blob:http://a/b"] {
            assert!(!si_apre(&u.parse().unwrap()), "{u}");
        }
    }
}
