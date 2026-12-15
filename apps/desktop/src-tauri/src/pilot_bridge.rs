//! Il **ponte Rust ↔ iframe** per i tool del browser (#249, fetta 1b).
//!
//! Il loop dei tool vive in Rust; il pilota (`clicca`/`scrivi`/`guarda`) vive DENTRO l'iframe,
//! raggiungibile solo via `postMessage` dal frontend. Questo modulo è il filo che li unisce:
//!
//! 1. il modello chiama un tool `browser_*`;
//! 2. `dispatch` genera un id, registra un canale d'attesa, ed **emette** l'evento `pilot://azione`;
//! 3. il frontend gira l'azione al pilota nell'iframe e ne rimanda l'esito col comando `pilot_result`;
//! 4. `dispatch` si sblocca con quell'esito (o va in timeout se l'anteprima non c'è / non risponde).
//!
//! È lo stesso registro di tool del canale API (`agent_tools`), così i browser tool si dichiarano una
//! volta sola e — in fetta 3 — l'MCP server per le CLI ci si appoggia sopra senza duplicare nulla.
//!
//! ⚠️ La logica pura (traduzione tool→azione, registro richieste) è testata sotto. Il giro completo
//! attraverso l'evento Tauri e l'iframe reale è **headed-deferred**: gira solo nell'app vera.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::agent_tools::{ToolResult, ToolSpec};

/// Handle dell'app, impostato all'avvio (una sola istanza) → l'evento verso l'iframe parte da qui.
static APP: OnceLock<AppHandle> = OnceLock::new();

pub fn init(app: AppHandle) {
    let _ = APP.set(app);
}

/// Ciò che il frontend consegna quando l'azione riesce: testo per il modello e, per `vedi`, uno
/// screenshot PNG (base64) da fargli VEDERE.
#[derive(Debug, Default, PartialEq)]
pub struct Risposta {
    pub testo: String,
    pub immagine: Option<String>,
}

/// Esito di un'azione: la risposta, o un messaggio d'errore.
type Esito = Result<Risposta, String>;

/// Richieste in volo: id → canale su cui arriverà l'esito dal frontend.
fn pending() -> &'static Mutex<HashMap<String, tokio::sync::oneshot::Sender<Esito>>> {
    static P: OnceLock<Mutex<HashMap<String, tokio::sync::oneshot::Sender<Esito>>>> =
        OnceLock::new();
    P.get_or_init(|| Mutex::new(HashMap::new()))
}

static SEQ: AtomicU64 = AtomicU64::new(1);

/// Il nome del tool appartiene al pilota del browser? (instrada il loop verso questo modulo).
pub fn is_pilot_tool(name: &str) -> bool {
    matches!(
        name,
        "browser_snapshot"
            | "browser_click"
            | "browser_type"
            | "browser_read"
            | "browser_wait"
            | "browser_see"
            | "browser_upload"
            | APRI_NEL_BROWSER
    )
}

/// Il comando che apre un sito nel browser della persona (RSNNC/reasonance#3). Il proprietario, 14/12/2026: «i siti
/// esterni si aprono con il browser di sistema. Ovunque». Non passa dall'anteprima: lo esegue Rust con l'opener del
/// sistema, su Windows, macOS e Linux.
const APRI_NEL_BROWSER: &str = "open_in_system_browser";

/// Solo indirizzi web completi (`http://`, `https://`), con un host: niente `file:`, niente `javascript:`, niente
/// programmi del sistema aperti per altre vie.
fn indirizzo_web(url: &str) -> Result<String, String> {
    let url = url.trim();
    let minuscolo = url.to_ascii_lowercase();
    let schema = ["https://", "http://"]
        .into_iter()
        .find(|p| minuscolo.starts_with(p))
        .ok_or_else(|| "only web addresses (http:// or https://) can be opened in the user's browser".to_string())?;
    let host = url[schema.len()..].split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(format!("not a valid web address: {url}"));
    }
    Ok(url.to_string())
}

fn apri_nel_browser(input: &Value) -> ToolResult {
    let url = match input.get("url").and_then(Value::as_str) {
        Some(u) => u,
        None => return ToolResult::err("missing argument: url".into()),
    };
    let url = match indirizzo_web(url) {
        Ok(u) => u,
        Err(e) => return ToolResult::err(e),
    };
    match tauri_plugin_opener::open_url(&url, None::<&str>) {
        Ok(()) => ToolResult::ok(format!(
            "Opened {url} in the user's own web browser, outside Reasonance. You cannot see or drive that window; \
             to read the content of the site, use a web fetch or search tool if you have one."
        )),
        Err(e) => ToolResult::err(format!("the user's browser could not be opened: {e}")),
    }
}

/// Traduce (nome tool del modello, argomenti) → azione per il pilota nell'iframe. Il frontend la
/// gira tale e quale: qui è l'unico posto che conosce la corrispondenza nomi↔azioni.
fn azione(name: &str, input: &Value) -> Result<Value, String> {
    let stringa = |k: &str| input.get(k).and_then(Value::as_str);
    let obbligatorio = |k: &str| stringa(k).ok_or_else(|| format!("missing argument: {k}"));
    match name {
        "browser_snapshot" => Ok(json!({ "tipo": "guarda" })),
        "browser_click" => Ok(json!({ "tipo": "clicca", "ref": obbligatorio("ref")? })),
        "browser_type" => Ok(json!({
            "tipo": "scrivi",
            "ref": obbligatorio("ref")?,
            "testo": stringa("text").unwrap_or(""),
        })),
        "browser_read" => {
            let mut a = json!({ "tipo": "leggi" });
            if let Some(r) = stringa("ref") {
                a["ref"] = json!(r);
            }
            Ok(a)
        }
        "browser_see" => Ok(json!({ "tipo": "vedi" })),
        "browser_upload" => Ok(json!({
            "tipo": "carica",
            "ref": obbligatorio("ref")?,
            "nome": stringa("name").unwrap_or("attachment"),
            "contenuto": stringa("content").unwrap_or(""),
            "base64": input.get("base64").and_then(Value::as_bool).unwrap_or(false),
        })),
        "browser_wait" => {
            let mut a = json!({ "tipo": "aspetta" });
            // i nomi del modello (inglesi) → le chiavi del protocollo interno col pilota
            for (dal_modello, interno) in [("name", "nome"), ("role", "ruolo"), ("text", "testo")] {
                if let Some(v) = stringa(dal_modello) {
                    a[interno] = json!(v);
                }
            }
            if input.get("network_idle").and_then(Value::as_bool).unwrap_or(false) {
                a["rete"] = json!(true);
            }
            if let Some(ms) = input.get("timeout_ms").and_then(Value::as_u64) {
                a["msMax"] = json!(ms);
            }
            Ok(a)
        }
        other => Err(format!("unknown browser tool: {other}")),
    }
}

/// I tool del browser offerti al modello. Nomi in stile ecosistema (`browser_*`, familiari al modello da Playwright
/// MCP); descrizioni, nomi e descrizioni dei parametri in INGLESE, come tutto ciò che va ai modelli (#264, regola del
/// 16/07/2026). Nomi dei parametri in snake_case.
pub fn specs() -> Vec<ToolSpec> {
    let solo_ref = json!({
        "type": "object",
        "properties": { "ref": { "type": "string", "description": "The @eN reference from browser_snapshot." } },
        "required": ["ref"]
    });
    vec![
        ToolSpec {
            name: "browser_snapshot",
            description: "Capture the live preview the user is looking at as an accessibility tree: the interactive \
                elements with their role, name and an @eN reference. Call it BEFORE acting, and again after any \
                action that changes the page (references are valid only for the latest snapshot).",
            input_schema: json!({ "type": "object", "properties": {} }),
        },
        ToolSpec {
            name: "browser_click",
            description: "Click the element identified by its @eN reference.",
            input_schema: solo_ref.clone(),
        },
        ToolSpec {
            name: "browser_type",
            description: "Type text into a field (input or textarea) identified by its @eN reference.",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "ref": { "type": "string", "description": "The field, from browser_snapshot." },
                    "text": { "type": "string", "description": "The text to type." }
                },
                "required": ["ref", "text"]
            }),
        },
        ToolSpec {
            name: "browser_read",
            description: "Read the visible text of one element (by its @eN reference) or of the whole page (no \
                arguments).",
            input_schema: json!({
                "type": "object",
                "properties": { "ref": { "type": "string", "description": "Optional @eN reference. Omit it for the whole page." } }
            }),
        },
        ToolSpec {
            name: "browser_wait",
            description: "Wait until an element (by name or role) or a text appears before going on. Use it when the \
                previous action updates the page asynchronously.",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "Expected accessible name (a part of it is enough)." },
                    "role": { "type": "string", "description": "Expected role (button, link, textbox…)." },
                    "text": { "type": "string", "description": "Expected text on the page." },
                    "network_idle": { "type": "boolean", "description": "Instead of an element, wait until the page stops loading data from the server (useful after a save or a navigation, when you do not know which element to wait for)." },
                    "timeout_ms": { "type": "integer", "description": "Maximum wait in milliseconds (default 5000)." }
                }
            }),
        },
        ToolSpec {
            name: "browser_see",
            description: "Take a SCREENSHOT of the live preview and show it to you, to judge how it looks (layout, \
                spacing, overlaps, contrast). browser_snapshot tells you WHAT is there; this lets you SEE how it \
                is rendered.",
            input_schema: json!({ "type": "object", "properties": {} }),
        },
        ToolSpec {
            name: APRI_NEL_BROWSER,
            description: "Open a website on the internet in the user's own web browser, outside Reasonance, when \
                the user wants to see it there. The live preview shows only the user's project. Reading, searching or \
                filling in external sites is work for your own web or browser tools; you cannot see or drive the \
                user's browser afterwards.",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "The full web address, starting with https:// or http://." }
                },
                "required": ["url"]
            }),
        },
        ToolSpec {
            name: "browser_upload",
            description: "Upload a file into a file field (input type=file) identified by its @eN reference. The \
                content is text, or base64 with base64=true for binary files.",
            input_schema: json!({
                "type": "object",
                "properties": {
                    "ref": { "type": "string", "description": "The file field, from browser_snapshot." },
                    "name": { "type": "string", "description": "File name (e.g. resume.pdf)." },
                    "content": { "type": "string", "description": "File content (text, or base64 when base64=true)." },
                    "base64": { "type": "boolean", "description": "true when content is base64 (a binary file)." }
                },
                "required": ["ref", "name", "content"]
            }),
        },
    ]
}

/// Esegue un tool del browser: emette l'azione verso l'iframe e attende l'esito dal frontend.
pub async fn dispatch(name: &str, input: &Value) -> ToolResult {
    if name == APRI_NEL_BROWSER {
        return apri_nel_browser(input);
    }
    let azione = match azione(name, input) {
        Ok(a) => a,
        Err(e) => return ToolResult::err(e),
    };
    let Some(app) = APP.get() else {
        return ToolResult::err("the live preview bridge is not ready".into());
    };

    let id = format!("pb{}", SEQ.fetch_add(1, Ordering::Relaxed));
    let (tx, rx) = tokio::sync::oneshot::channel::<Esito>();
    pending().lock().unwrap().insert(id.clone(), tx);

    if let Err(e) = app.emit("pilot://azione", json!({ "id": id, "azione": azione })) {
        pending().lock().unwrap().remove(&id);
        return ToolResult::err(format!("could not send the action to the live preview: {e}"));
    }

    match tokio::time::timeout(Duration::from_secs(20), rx).await {
        Ok(Ok(Ok(r))) => match r.immagine {
            Some(img) => ToolResult::ok_image(r.testo, img),
            None => ToolResult::ok(r.testo),
        },
        Ok(Ok(Err(err))) => ToolResult::err(err),
        // il canale è stato chiuso senza risposta (frontend sparito a metà)
        Ok(Err(_)) => ToolResult::err("the live preview did not answer".into()),
        // timeout: quasi sempre = nessuna anteprima aperta. Onesto, non un finto successo.
        Err(_) => {
            pending().lock().unwrap().remove(&id);
            ToolResult::err(
                "the live preview did not answer in time: is it open and loaded in Reasonance?".into(),
            )
        }
    }
}

/// Il frontend consegna l'esito dell'azione (correlato per `id`). Chiude la richiesta in volo.
/// `immagine` = screenshot PNG base64 (solo per `vedi`).
#[tauri::command]
pub fn pilot_result(
    id: String,
    ok: bool,
    dati: Option<String>,
    immagine: Option<String>,
    errore: Option<String>,
) {
    if let Some(tx) = pending().lock().unwrap().remove(&id) {
        let esito = if ok {
            Ok(Risposta {
                testo: dati.unwrap_or_default(),
                immagine,
            })
        } else {
            Err(errore.unwrap_or_else(|| "the action failed without details".into()))
        };
        let _ = tx.send(esito); // il ricevente può essere già andato (timeout): non è un errore
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn instrada_solo_i_tool_browser() {
        assert!(is_pilot_tool("browser_click"));
        assert!(is_pilot_tool("browser_snapshot"));
        assert!(!is_pilot_tool("read_file"));
        assert!(!is_pilot_tool("bash"));
    }

    #[test]
    fn apre_nel_browser_solo_indirizzi_web() {
        assert!(is_pilot_tool("open_in_system_browser"));
        assert_eq!(indirizzo_web(" https://example.com/a?b#c ").unwrap(), "https://example.com/a?b#c");
        assert_eq!(indirizzo_web("HTTP://Example.com").unwrap(), "HTTP://Example.com");
        for cattivo in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "example.com",
            "https://",
            "https:///x",
            "https://a b.it",
            "C:\\Windows\\notepad.exe",
            "ftp://a.it",
        ] {
            assert!(indirizzo_web(cattivo).is_err(), "{cattivo} non doveva passare");
        }
        // senza indirizzo, o con uno sbagliato, si dice al modello che cosa non va: niente si apre
        assert!(apri_nel_browser(&json!({})).is_error);
        assert!(apri_nel_browser(&json!({ "url": "file:///x" })).is_error);
    }

    #[test]
    fn ogni_spec_e_instradabile_e_viceversa() {
        // Nessun tool dichiarato al modello che il router non riconosca, e nessun buco.
        for s in specs() {
            assert!(is_pilot_tool(s.name), "spec non instradata: {}", s.name);
        }
    }

    #[test]
    fn traduce_i_tool_in_azioni_del_pilota() {
        assert_eq!(
            azione("browser_snapshot", &json!({})).unwrap(),
            json!({ "tipo": "guarda" })
        );
        assert_eq!(
            azione("browser_click", &json!({ "ref": "e4" })).unwrap(),
            json!({ "tipo": "clicca", "ref": "e4" })
        );
        assert_eq!(
            azione("browser_type", &json!({ "ref": "e2", "text": "ciao" })).unwrap(),
            json!({ "tipo": "scrivi", "ref": "e2", "testo": "ciao" })
        );
        // leggi senza ref = tutta la pagina
        assert_eq!(azione("browser_read", &json!({})).unwrap(), json!({ "tipo": "leggi" }));
        assert_eq!(
            azione("browser_wait", &json!({ "text": "Salvato", "timeout_ms": 3000 })).unwrap(),
            json!({ "tipo": "aspetta", "testo": "Salvato", "msMax": 3000 })
        );
        assert_eq!(
            azione("browser_wait", &json!({ "network_idle": true })).unwrap(),
            json!({ "tipo": "aspetta", "rete": true })
        );
        assert_eq!(azione("browser_see", &json!({})).unwrap(), json!({ "tipo": "vedi" }));
        assert_eq!(
            azione(
                "browser_upload",
                &json!({ "ref": "e3", "name": "cv.pdf", "content": "X", "base64": true })
            )
            .unwrap(),
            json!({ "tipo": "carica", "ref": "e3", "nome": "cv.pdf", "contenuto": "X", "base64": true })
        );
    }

    #[test]
    fn argomenti_obbligatori_mancanti_danno_errore_non_panico() {
        assert!(azione("browser_click", &json!({})).is_err(), "clicca senza ref");
        // browser_type senza «text» è lecito (default = stringa vuota): richiede solo «ref».
        assert!(azione("browser_type", &json!({ "ref": "e1" })).is_ok());
        assert!(azione("browser_type", &json!({})).is_err(), "scrivi senza ref");
        assert!(azione("ignoto", &json!({})).is_err());
    }

    #[tokio::test]
    async fn pilot_result_sblocca_la_richiesta_giusta() {
        let (tx, rx) = tokio::sync::oneshot::channel::<Esito>();
        pending().lock().unwrap().insert("test-ok".into(), tx);
        pilot_result("test-ok".into(), true, Some("albero…".into()), None, None);
        let r = rx.await.unwrap().unwrap();
        assert_eq!(r.testo, "albero…");
        assert!(r.immagine.is_none());
    }

    #[tokio::test]
    async fn pilot_result_porta_l_immagine_di_vedi() {
        let (tx, rx) = tokio::sync::oneshot::channel::<Esito>();
        pending().lock().unwrap().insert("test-img".into(), tx);
        pilot_result("test-img".into(), true, Some("screenshot".into()), Some("BASE64".into()), None);
        let r = rx.await.unwrap().unwrap();
        assert_eq!(r.immagine.as_deref(), Some("BASE64"));
    }

    #[tokio::test]
    async fn pilot_result_propaga_l_errore() {
        let (tx, rx) = tokio::sync::oneshot::channel::<Esito>();
        pending().lock().unwrap().insert("test-err".into(), tx);
        pilot_result("test-err".into(), false, None, None, Some("disabilitato".into()));
        assert_eq!(rx.await.unwrap(), Err("disabilitato".to_string()));
    }

    #[test]
    fn pilot_result_su_id_ignoto_non_panica() {
        pilot_result("mai-visto".into(), true, Some("x".into()), None, None);
    }
}
