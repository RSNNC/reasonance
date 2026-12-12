//! **Accelerazione grafica**: l'interruttore, e le DUE variabili che non vanno confuse.
//!
//! ## Due leve diverse, e la differenza conta
//! WebKitGTK ne espone due, e all'inizio le avevo scambiate per la stessa cosa:
//!
//! - **`WEBKIT_DISABLE_COMPOSITING_MODE`** (da WebKitGTK 2.14) spegne **davvero** il compositing su
//!   GPU: si rende in CPU. È l'equivalente di «Usa l'accelerazione hardware quando disponibile» di
//!   Firefox, ed è quello che l'**interruttore dell'utente** deve pilotare — perché è l'unico che fa
//!   ciò che l'etichetta promette.
//!
//! - **`WEBKIT_DISABLE_DMABUF_RENDERER`** (da 2.41) NON spegne l'accelerazione: disattiva solo il
//!   percorso DMA-BUF di condivisione dei buffer, e WebKit ripiega su WPE/X11 — **ancora accelerato**.
//!   È un **workaround per driver rotti**, non una preferenza: qui lo usiamo solo per la rete di
//!   sicurezza NVIDIA (finestra bianca, WebKit bug 262607, chiuso WONTFIX a monte).
//!
//! Sono ORTOGONALI, ed è per questo che si possono tenere separate: su NVIDIA disattiviamo il DMA-BUF
//! (contro la finestra bianca) e l'utente può comunque scegliere se vuole il compositing su GPU.
//!
//! ## Perché non c'è su Windows e macOS
//! Non perché lì l'accelerazione non esista — esiste, ed è accesa. È che incorporiamo la webview del
//! sistema, e ogni motore espone (o no) le proprie manopole: WebView2 eredita `--disable-gpu` da
//! Chromium ma **Microsoft dice esplicitamente di non usarlo** se non per diagnosi, e in Chromium
//! stesso è noto per non funzionare in modo affidabile; WKWebView **non espone alcuna API pubblica**.
//! Tauri non ha una leva propria: la feature request è aperta (tauri#4438, wry#625). Firefox invece
//! un interruttore vero ce l'ha perché Firefox *è* il motore — non ne incorpora uno d'altri.
//!
//! ## Perché un file, e non una preferenza come le altre
//! Queste variabili WebKit le legge **all'avvio del processo**, prima che la webview esista. Quando
//! il frontend è vivo per dirci cosa preferisce l'utente, è già troppo tardi. Quindi la preferenza
//! sta su disco e la leggiamo noi, in `run()`, prima di tutto — e cambiarla **richiede un riavvio**.
//! L'UI lo dice, e offre di riavviare.
//!
//! ## Perché non usiamo le API di Tauri per il path
//! Stesso motivo: all'avvio l'`AppHandle` non c'è ancora. Ricalcoliamo la stessa cartella che userebbe
//! Tauri (le convenzioni XDG / AppData / Application Support con il nostro identifier), così il file
//! sta dove uno se lo aspetta.
//!
//! ## ⚠️ Quanto risparmia: NON è verificato su hardware vero
//! Le misure di #235 (compositing acceso 651MB, spento 231MB) vengono da una macchina **senza GPU**,
//! dove l'accelerazione gira su llvmpipe (software) e i buffer stanno in RAM di sistema. Su una GPU
//! vera quei buffer potrebbero vivere in VRAM e non comparire affatto nell'RSS. Il risparmio va
//! **rimisurato sull'hardware dell'utente** prima di raccontarlo come un fatto.

use crate::parola;
use std::path::PathBuf;

const IDENTIFIER: &str = "com.reasonance.app";
const FILE: &str = "grafica.json";

/// La cartella di configurazione dell'app, ricalcolata a mano (l'AppHandle qui non esiste ancora).
fn config_dir() -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        let base = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
        Some(base.join(IDENTIFIER))
    }
    #[cfg(target_os = "windows")]
    {
        Some(PathBuf::from(std::env::var_os("APPDATA")?).join(IDENTIFIER))
    }
    #[cfg(target_os = "macos")]
    {
        Some(
            PathBuf::from(std::env::var_os("HOME")?)
                .join("Library/Application Support")
                .join(IDENTIFIER),
        )
    }
}

/// L'accelerazione è attiva? **Default: sì** — è la scelta giusta per la maggioranza (l'app è più
/// fluida) e chi ha poca RAM può spegnerla. Un file assente o illeggibile = default, mai un errore:
/// una preferenza corrotta non deve impedire all'app di partire.
pub fn acceleration_enabled() -> bool {
    let Some(p) = config_dir().map(|d| d.join(FILE)) else {
        return true;
    };
    let Ok(raw) = std::fs::read_to_string(p) else {
        return true;
    };
    serde_json::from_str::<serde_json::Value>(&raw)
        .ok()
        .and_then(|v| v.get("acceleration").and_then(|b| b.as_bool()))
        .unwrap_or(true)
}

/// Scrive la preferenza. Ha effetto al prossimo avvio: qui non possiamo far altro.
fn write(enabled: bool) -> Result<(), String> {
    let dir = config_dir().ok_or_else(|| parola!("rust_graphics_cartella_non_trovata"))?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let body = serde_json::json!({ "acceleration": enabled });
    std::fs::write(dir.join(FILE), body.to_string()).map_err(|e| e.to_string())
}

/// Cosa va spento, e per colpa di chi. **Due decisioni indipendenti, due variabili diverse** — ed è
/// tutto il punto di questo modulo.
#[derive(Debug, PartialEq, Eq)]
#[cfg(any(target_os = "linux", test))] // la usa solo `apply_startup_preference`, che esiste solo su Linux (#269)
pub struct Ambiente {
    /// `WEBKIT_DISABLE_DMABUF_RENDERER` — **rete di sicurezza NVIDIA**, non una preferenza.
    /// Sui driver proprietari il percorso DMA-BUF fa uscire la finestra **bianca** (WebKit 262607,
    /// WONTFIX a monte). ⚠️ **Non** spegne l'accelerazione: WebKit ripiega su WPE/X11, che è ancora
    /// accelerato. L'utente non deve poterlo disattivare dalla UI: se la finestra esce bianca, da lì
    /// dentro non la si rimette a posto.
    pub disabilita_dmabuf: bool,
    /// `WEBKIT_DISABLE_COMPOSITING_MODE` — **la scelta dell'utente**. Questa spegne il compositing su
    /// GPU sul serio (si rende in CPU): è l'unica variabile che mantiene ciò che l'etichetta
    /// «Accelerazione grafica» promette.
    pub disabilita_compositing: bool,
}

/// La decisione, **pura**: niente ambiente, niente filesystem — così è testabile per davvero,
/// invece di essere una funzione che tocca il mondo e si può solo guardare da fuori.
#[cfg(any(target_os = "linux", test))]
pub fn decidi(nvidia: bool, accelerazione_scelta: bool) -> Ambiente {
    Ambiente {
        disabilita_dmabuf: nvidia,
        disabilita_compositing: !accelerazione_scelta,
    }
}

/// Prepara l'ambiente **prima** che WebKit nasca.
///
/// Una variabile già presente nell'ambiente vince su tutto: chi sa quello che fa non va contraddetto.
#[cfg(target_os = "linux")]
pub fn apply_startup_preference() {
    let a = decidi(
        std::path::Path::new("/sys/module/nvidia").exists(),
        acceleration_enabled(),
    );
    if a.disabilita_dmabuf && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        // SAFETY: chiamata solo da `run()` (lib.rs) PRIMA del Builder di Tauri: un thread solo.
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
    }
    if a.disabilita_compositing && std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
        // SAFETY: chiamata solo da `run()` (lib.rs) PRIMA del Builder di Tauri: un thread solo.
        unsafe { std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1") };
    }
}

#[cfg(not(target_os = "linux"))]
pub fn apply_startup_preference() {}

/// Stato dell'interruttore per l'UI.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphicsState {
    /// L'interruttore ha effetto su questo sistema? Solo su Linux/WebKitGTK. Non perché altrove
    /// l'accelerazione non esista — esiste — ma perché quei motori non ci danno la manopola: su
    /// WebView2 `--disable-gpu` è sconsigliato da Microsoft stessa e inaffidabile in Chromium,
    /// WKWebView non espone nulla di pubblico. Mostrare un interruttore che non fa niente sarebbe
    /// una bugia (vedi la nota in cima al modulo).
    pub supported: bool,
    pub enabled: bool,
}

#[tauri::command]
pub fn graphics_get(webview: tauri::Webview) -> Result<GraphicsState, String> {
    crate::webview_guard::ensure_main(&webview)?;
    Ok(GraphicsState {
        supported: cfg!(target_os = "linux"),
        enabled: acceleration_enabled(),
    })
}

#[tauri::command]
pub fn graphics_set(webview: tauri::Webview, enabled: bool) -> Result<(), String> {
    crate::webview_guard::ensure_main(&webview)?;
    write(enabled)
}

/// Riavvia l'app, perché la scelta sull'accelerazione ha effetto solo all'avvio del processo.
///
/// Usiamo il riavvio del **core** di Tauri, non il plugin `process`: quel plugin è compilato solo su
/// Windows/macOS (ci serve per l'updater integrato) — cioè proprio NON su Linux, l'unico sistema
/// dove questo interruttore esiste. Chiamare `relaunch()` di là avrebbe lasciato all'utente un
/// pulsante morto in mano.
#[tauri::command]
pub fn graphics_restart(webview: tauri::Webview, app: tauri::AppHandle) -> Result<(), String> {
    crate::webview_guard::ensure_main(&webview)?;
    tauri::process::restart(&tauri::Manager::env(&app)); // non ritorna
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Il contratto che conta all'avvio: **nessun file, o file spazzatura, non deve mai spegnere
    /// l'accelerazione per sbaglio**. Il default è "acceso", e un errore di lettura non è un "no".
    #[cfg(target_os = "linux")] // il dirottamento di XDG_CONFIG_HOME vale solo qui
    #[test]
    fn senza_preferenza_o_con_un_file_rotto_l_accelerazione_resta_accesa() {
        let dir = std::env::temp_dir().join(format!("reasonance_gfx_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // Isoliamo la cartella di configurazione dirottando l'ambiente.
        let vecchio = std::env::var_os("XDG_CONFIG_HOME");
        // SAFETY (solo test): cambiare l'ambiente mentre `cargo test` esegue altri test in parallelo è
        // una corsa possibile se un altro thread lo legge in quell'istante. Nessun altro test legge
        // XDG_CONFIG_HOME: il rischio residuo è accettato qui, e va tolto se un test nuovo lo legge.
        unsafe { std::env::set_var("XDG_CONFIG_HOME", &dir) };

        assert!(acceleration_enabled(), "senza file deve essere ACCESA");

        let app = dir.join(IDENTIFIER);
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(app.join(FILE), "{ questo non è json").unwrap();
        assert!(acceleration_enabled(), "file rotto → default, non 'spenta'");

        std::fs::write(app.join(FILE), r#"{"acceleration":false}"#).unwrap();
        assert!(!acceleration_enabled(), "la scelta esplicita dev'essere rispettata");

        std::fs::write(app.join(FILE), r#"{"acceleration":true}"#).unwrap();
        assert!(acceleration_enabled());

        match vecchio {
            // SAFETY (solo test): come sopra.
            Some(v) => unsafe { std::env::set_var("XDG_CONFIG_HOME", v) },
            // SAFETY (solo test): come sopra.
            None => unsafe { std::env::remove_var("XDG_CONFIG_HOME") },
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// ⚠️ L'errore da cui nasce questa separazione: avevo cablato l'interruttore «Accelerazione
    /// grafica» su `WEBKIT_DISABLE_DMABUF_RENDERER`, che **non spegne l'accelerazione** — disattiva
    /// solo il percorso DMA-BUF, e WebKit ripiega su WPE/X11, ancora accelerato. L'interruttore
    /// avrebbe promesso una cosa e fatta un'altra. Quella che fa ciò che l'etichetta dice è
    /// `WEBKIT_DISABLE_COMPOSITING_MODE`.
    ///
    /// Le due leve sono ORTOGONALI, e le quattro combinazioni qui sotto lo inchiodano: la scelta
    /// dell'utente non tocca mai il workaround NVIDIA, e il workaround NVIDIA non spegne mai
    /// l'accelerazione alle spalle dell'utente.
    #[test]
    fn le_due_leve_di_webkit_sono_indipendenti() {
        // Niente NVIDIA, accelerazione voluta: non si tocca niente.
        assert_eq!(
            decidi(false, true),
            Ambiente {
                disabilita_dmabuf: false,
                disabilita_compositing: false
            }
        );

        // L'utente spegne l'accelerazione: cade il compositing, NON il DMA-BUF.
        assert_eq!(
            decidi(false, false),
            Ambiente {
                disabilita_dmabuf: false,
                disabilita_compositing: true
            }
        );

        // NVIDIA: cade il DMA-BUF (finestra bianca) ma l'accelerazione resta ACCESA — è la scelta
        // dell'utente, e il workaround non gliela deve portare via di nascosto.
        assert_eq!(
            decidi(true, true),
            Ambiente {
                disabilita_dmabuf: true,
                disabilita_compositing: false
            }
        );

        // NVIDIA + l'utente vuole spegnere: cadono entrambe, ognuna per il suo motivo.
        assert_eq!(
            decidi(true, false),
            Ambiente {
                disabilita_dmabuf: true,
                disabilita_compositing: true
            }
        );
    }
}
