//! Comandi Tauri per il **server dell'Anteprima**. La logica HTTP/sicurezza vive nel crate autonomo
//! `preview-server` (testabile in CI headless, senza GTK); qui restano solo il ponte verso il
//! frontend e lo stato gestito. Un server per volta (l'Anteprima è una): sostituire lo stato ferma
//! il precedente via `Drop`.
//!
//! Due modi, decisi dal frontend:
//!  - `folder` → serviamo la cartella del progetto (il sito che l'agente ha appena scritto);
//!  - `upstream` → facciamo da **reverse-proxy** a un dev-server o a un sito in cloud.
//!
//! In entrambi i casi il server **inietta il bridge nell'HTML**: è ciò che permette all'anteprima di
//! essere un semplice `<iframe>` invece della webview nativa (rotta su Linux, Tauri #10420).
//!
//! ⚠️ Il server dev'essere NOSTRO: quello avviato dall'agente muore a fine turno (Claude Code
//! uccide i suoi processi in background) — verificato dal vivo.

use std::path::PathBuf;
use std::sync::Mutex;

use preview_server::{Origin, PreviewServer};

use crate::ripristino;

/// Stato gestito da Tauri: il server dell'anteprima attualmente attivo (al più uno).
#[derive(Default)]
pub struct LocalServerState(pub Mutex<Option<PreviewServer>>);

/// Il server della pagina com'era (#387, «Guarda com'era»): un secondo server, in sola lettura, che serve un punto di
/// ripristino accanto a quello di adesso. Al più uno: guardare un altro punto sostituisce il precedente.
#[derive(Default)]
pub struct PassatoServerState(pub Mutex<Option<PreviewServer>>);

/// Avvia (o riavvia) il server dell'anteprima. Esattamente uno fra `folder` e `upstream`.
/// `script` è il sorgente del bridge (unica fonte di verità in TS) da iniettare nell'HTML servito.
/// Ritorna l'URL del NOSTRO server: è lì che punterà l'iframe, mai al sito remoto.
#[tauri::command]
pub async fn preview_serve(
    webview: tauri::Webview,
    state: tauri::State<'_, LocalServerState>,
    folder: Option<String>,
    upstream: Option<String>,
    script: String,
) -> Result<String, String> {
    crate::webview_guard::ensure_main(&webview)?;
    let origin = match (folder, upstream) {
        (Some(f), None) => Origin::Folder(PathBuf::from(f)),
        (None, Some(u)) => Origin::Upstream(u),
        _ => return Err("indicare esattamente una fra `folder` e `upstream`".into()),
    };

    let server = PreviewServer::start(origin, script).await?;
    let url = server.url();
    // NB: il lock si prende DOPO l'await (un MutexGuard non attraversa un await).
    let mut guard = state.0.lock().map_err(|_| "stato del server corrotto")?;
    // Assegnare droppa l'eventuale server precedente → il suo `Drop` lo ferma (uno per volta).
    *guard = Some(server);
    Ok(url)
}

/// Ferma il server dell'anteprima (no-op se non c'è).
#[tauri::command]
pub fn preview_serve_stop(state: tauri::State<'_, LocalServerState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|_| "stato del server corrotto")?;
    *guard = None; // `Drop` ferma il server.
    Ok(())
}

/// Il solo ponte della pagina di allora: una riga che, premuto Esc dentro la pagina, lo dice alla finestra che la contiene
/// (`reasonance:passato-esc`, letto da `Pagina.svelte`, che lo accetta solo dalla cornice e dall'origine della pagina di
/// allora). Il fuoco dentro una pagina non arriva alla finestra: senza questo Esc non tornerebbe ad adesso. Non è il ponte di
/// «Indica una parte»: nel passato non si indica niente, non si presta la finestra ai comandi del browser, non si legge
/// niente. Una pagina che gestisce Esc da sé (`defaultPrevented`) la si lascia fare.
/// Dice anche un link verso un sito su internet (`reasonance:passato-esterno`): si apre nel browser della persona, mai
/// dentro la pagina di allora (RSNNC/reasonance#3).
pub const PONTE_PASSATO: &str = "(function(){if(window.parent===window)return;addEventListener('keydown',function(e){if(e.key==='Escape'&&!e.defaultPrevented)window.parent.postMessage({type:'reasonance:passato-esc'},'*');});addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(!a||e.defaultPrevented)return;var u;try{u=new URL(a.href,location.href);}catch(x){return;}if(!/^https?:$/.test(u.protocol)||u.origin===location.origin||/^(localhost|127(\\.\\d+){3}|\\[::1\\])$/i.test(u.hostname))return;e.preventDefault();window.parent.postMessage({type:'reasonance:passato-esterno',url:u.href},'*');});})();";

/// Serve com'era la pagina in un punto di ripristino (#387): i file vengono dall'archivio, in sola lettura, mai dalla
/// cartella della persona. Un punto senza `index.html`, o con `package.json` (un sito da costruire), non si serve e lo
/// dice. Il solo ponte iniettato è `PONTE_PASSATO` (Esc): nel passato non si indica niente e l'AI non ci lavora.
#[tauri::command]
pub async fn preview_serve_punto(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    state: tauri::State<'_, PassatoServerState>,
    cartella: String,
    punto: String,
) -> Result<String, String> {
    crate::webview_guard::ensure_main(&webview)?;
    let radice = ripristino::radice_archivi(&app)?;
    let file = tauri::async_runtime::spawn_blocking(move || ripristino::file_del_punto(&radice, &cartella, &punto))
        .await
        .map_err(|e| e.to_string())??;
    let server = PreviewServer::start(Origin::Punto(file), PONTE_PASSATO.to_string()).await?;
    let url = server.url();
    let mut guard = state.0.lock().map_err(|_| "stato del server corrotto")?;
    *guard = Some(server);
    Ok(url)
}

/// Ferma il server della pagina com'era (no-op se non c'è).
#[tauri::command]
pub fn preview_serve_punto_stop(state: tauri::State<'_, PassatoServerState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|_| "stato del server corrotto")?;
    *guard = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::PONTE_PASSATO;

    /// Nella pagina di allora entra una riga sola, e dice solo «Esc»: niente rete, niente lettura della pagina, niente comandi.
    #[test]
    fn il_ponte_della_pagina_di_allora_dice_solo_esc_e_i_siti_esterni() {
        assert!(PONTE_PASSATO.contains("reasonance:passato-esc"));
        assert!(PONTE_PASSATO.contains("'Escape'"));
        assert!(PONTE_PASSATO.contains("window.parent.postMessage"));
        // un sito su internet cliccato nella pagina di allora va al browser della persona (RSNNC/reasonance#3)
        assert!(PONTE_PASSATO.contains("reasonance:passato-esterno"));
        for vietato in ["fetch", "XMLHttpRequest", "WebSocket", "eval", "document.", "localStorage", "cookie"] {
            assert!(!PONTE_PASSATO.contains(vietato), "il ponte del passato non deve usare {vietato}");
        }
        // una riga, senza a capo: sta in un <script> e non rompe l'HTML
        assert!(!PONTE_PASSATO.contains('\n') && !PONTE_PASSATO.contains("</script"));
    }

    /// Esce nell'HTML servito, in fondo al <body>.
    #[test]
    fn il_ponte_entra_nell_html_del_passato() {
        let html = preview_server::inject_bridge("<html><body><h1>ciao</h1></body></html>", PONTE_PASSATO);
        assert!(html.contains("reasonance:passato-esc"));
        assert!(html.find("<h1>").unwrap() < html.find("reasonance:passato-esc").unwrap());
    }
}
