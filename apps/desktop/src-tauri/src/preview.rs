//! Anteprima — **finestra staccata**. Tutto il resto (embedding, bounds, iniezione, IPC dalla
//! pagina) è sparito, e vale la pena dire perché.
//!
//! Prima l'anteprima era una **webview NATIVA figlia** (`add_child`, feature `unstable`) piazzata
//! sopra il riquadro del pannello. Serviva a iniettare il bridge in una pagina di ALTRA ORIGINE
//! (il dev-server dell'utente), cosa che un `<iframe>` non può fare.
//!
//! **Su Linux non funziona e non è colpa nostra**: Tauri **#10420** / **#13071** — le webview figlie
//! vengono impilate da GTK e `set_bounds`/`set_position` non le sposta (segnalato proprio su
//! Arch+KDE Wayland; `build_as_child` è documentata «Linux (X11 Only)»). Verificato dal vivo: la
//! webview finiva a tutta larghezza sotto il pannello, coprendo il composer. Bug aperti anche su
//! macOS (#11376, #9611).
//!
//! **Soluzione**: la pagina la **serviamo noi** (crate `preview-server`) e le **iniettiamo il bridge
//! nell'HTML** mentre passa. Così l'origine non è più un ostacolo e l'anteprima torna a essere un
//! banale `<iframe>`, posizionato dal CSS, identico su tutti i sistemi.
//!
//! Ricaduta di sicurezza (in meglio): l'iframe punta SEMPRE al nostro server loopback, quindi è
//! **cross-origin** rispetto all'app → la pagina non può raggiungere l'IPC di Tauri. La capability
//! `preview-remote` e il comando `preview_event` **non servono più e sono stati rimossi**. Il bridge
//! risponde via `postMessage`, che cross-origin funziona.

use crate::parola;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

const DETACHED: &str = "preview-detached";

/// Apre l'anteprima in una finestra separata — **con l'annotazione funzionante**.
///
/// ⚠️ Prima questa finestra caricava l'URL dell'anteprima DIRETTAMENTE (`WebviewUrl::External`). Il
/// bridge c'era, ma parlava nel vuoto: in una finestra di primo livello `window.parent == window`,
/// quindi i suoi `postMessage` tornavano a se stesso e nessuno li ascoltava. Dal collaudo: «quando
/// la finestra si stacca, la selezione degli elementi con relativo commento non funziona».
///
/// Ora carichiamo una **pagina dell'app** (`/anteprima?src=…`) che contiene lo stesso `<iframe>` del
/// pannello: il bridge ritrova un `parent` che lo ascolta, e la pagina — essendo la nostra origine —
/// può rimandare il prompt annotato alla chat con un evento Tauri. La webview che carica il sito
/// dell'utente resta comunque l'iframe interno, cross-origin: nessuna concessione di sicurezza.
#[tauri::command]
pub async fn preview_detach(
    webview: tauri::Webview,
    app: AppHandle,
    url: String,
    nome: Option<String>,
) -> Result<(), String> {
    crate::webview_guard::ensure_main(&webview)?;
    // Validiamo comunque l'URL: finisce in una query string, e roba non parsabile non la vogliamo.
    let parsed: tauri::Url = url
        .parse()
        .map_err(|_| parola!("rust_preview_url_non_valido", url = url))?;

    if let Some(win) = app.get_webview_window(DETACHED) {
        let _ = win.close();
    }
    // Il nome del progetto (luogo 18): il titolo della finestra «Ciclofficina Rossi · la pagina» e, nella pagina, «La
    // richiesta va nella chat di …». Si accorcia: è solo un'etichetta.
    let nome: String = nome
        .unwrap_or_default()
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect();
    // La barra finale NON è un dettaglio: il protocollo asset di Tauri risolve i path come cartelle,
    // e `anteprima/index.html` lo trova solo così (vedi `routes/anteprima/+page.ts`).
    let mut page = format!("/anteprima/?src={}", urlencoding_minimo(parsed.as_str()));
    let titolo = if nome.is_empty() {
        parola!("rust_preview_titolo")
    } else {
        page.push_str(&format!("&nome={}", urlencoding_minimo(&nome)));
        parola!("rust_preview_titolo_con_nome", nome = nome)
    };
    // #428 (17/12/2026, KDE Plasma su Wayland, dentro vibedrive): la finestra si apriva a tutto schermo e non si chiudeva.
    // La misura la decidiamo noi, dallo schermo della finestra principale: mai più grande di quattro quinti, al centro, mai
    // massimizzata né a tutto schermo all'apertura.
    let schermo = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .map(|m| {
            let s = m.size().to_logical::<f64>(m.scale_factor());
            (s.width, s.height)
        });
    let (larga, alta) = misura_staccata(schermo);
    let handle = app.clone();
    WebviewWindowBuilder::new(&app, DETACHED, WebviewUrl::App(page.into()))
        .on_new_window(move |url, _| crate::finestre_nuove::chiesta(&handle, url))
        .title(titolo)
        .inner_size(larga, alta)
        .min_inner_size(MINIMA.0.min(larga), MINIMA.1.min(alta))
        .maximized(false)
        .fullscreen(false)
        .center()
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// La misura più piccola della finestra staccata: quella di una pagina ancora leggibile (la finestra di 800×600 di CLAUDE.md,
/// meno la barra del sistema).
const MINIMA: (f64, f64) = (640.0, 480.0);

/// La misura della finestra staccata (in punti logici), dallo schermo (logico) dove sta la finestra principale: 1024×768, ma
/// mai più di quattro quinti dello schermo, così resta una finestra con la sua barra e il resto dello schermo si vede. Senza
/// schermo noto, 1024×768.
fn misura_staccata(schermo: Option<(f64, f64)>) -> (f64, f64) {
    const SERIE: (f64, f64) = (1024.0, 768.0);
    match schermo {
        Some((l, a)) if l > 0.0 && a > 0.0 => (SERIE.0.min(l * 0.8), SERIE.1.min(a * 0.8)),
        _ => SERIE,
    }
}

/// Chiusa la finestra principale, si chiude anche la staccata (#428): prima restava aperta da sola, Reasonance non usciva e
/// l'unico modo di chiuderla era uccidere il processo.
pub fn chiudi_con_la_principale(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(DETACHED) {
        let _ = win.close();
    }
}

/// Percent-encoding dei caratteri che romperebbero la query (`&`, `#`, `?`, spazi, `%`).
/// Non serve una libreria: l'URL viene da noi (loopback o indirizzo digitato) ed è già parsato.
fn urlencoding_minimo(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b':' | b'/' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Chiude la finestra staccata (idempotente) e porta davanti la principale (#428): la pagina è tornata nel risultato, e chi
/// l'ha riportata con Esc o dal comando della finestra staccata sta guardando quella che si è appena chiusa. Su Wayland
/// l'ultimo passo di `porta_davanti` (il fuoco) può essere negato dal sistema; gli altri due no.
#[tauri::command]
pub fn preview_close(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(DETACHED) {
        let _ = win.close();
    }
    crate::notifiche::porta_davanti(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{misura_staccata, urlencoding_minimo};

    /// #428: mai più grande dello schermo; su uno schermo grande la misura di sempre.
    #[test]
    fn la_finestra_staccata_non_copre_mai_lo_schermo() {
        assert_eq!(misura_staccata(Some((2560.0, 1440.0))), (1024.0, 768.0));
        assert_eq!(misura_staccata(Some((1280.0, 800.0))), (1024.0, 640.0));
        let (l, a) = misura_staccata(Some((1024.0, 600.0)));
        assert!(l < 1024.0 && a < 600.0, "copre lo schermo piccolo: {l}×{a}");
        assert_eq!(misura_staccata(None), (1024.0, 768.0));
        assert_eq!(misura_staccata(Some((0.0, 0.0))), (1024.0, 768.0));
    }

    #[test]
    fn l_url_dell_anteprima_sopravvive_alla_query() {
        // Il caso normale: loopback, resta leggibile.
        assert_eq!(
            urlencoding_minimo("http://127.0.0.1:54321/"),
            "http://127.0.0.1:54321/"
        );
        // I caratteri che TRONCHEREBBERO la query (`&`, `#`, `?`) devono essere codificati, o la
        // finestra staccata riceverebbe mezzo indirizzo e mostrerebbe una pagina bianca.
        assert_eq!(
            urlencoding_minimo("http://a.it/x?y=1&z=2#frag"),
            "http://a.it/x%3Fy%3D1%26z%3D2%23frag"
        );
        assert_eq!(urlencoding_minimo("http://a.it/un file"), "http://a.it/un%20file");
    }
}
