//! Collegare un'AI dall'app, senza terminale (#200).
//!
//! I passi li dichiara la RICETTA di ogni CLI (`login.methods`, contratto 0.5.0); qui ci sono i meccanismi, uguali per
//! tutte, e nessuna conoscenza di una CLI in particolare:
//! - **link + codice** e **link + attesa**: si lancia il comando di login della CLI, si legge ciò che scrive, si
//!   riconoscono il link (intero, anche se è lungo 700 caratteri) e la richiesta del codice, e si scrive il codice che
//!   la persona incolla nella finestra di Reasonance. Verificato il 04/11/2026 su claude `auth login`, qodercli
//!   `login`, codex `login`, agy `acp --login` (cartelle vuote, codici finti).
//! - **chiave**: data una volta al comando della CLI (codex `login --with-api-key`), oppure tenuta nel portachiavi del
//!   sistema e passata alla CLI come variabile a ogni lancio (qwen `OPENAI_API_KEY`).
//! - **terminale**: per le CLI che si collegano solo in un terminale vero (opencode `auth login`) si apre il terminale
//!   del sistema col comando già scritto; poi l'interfaccia ricontrolla l'accesso finché non è pronta.
//!
//! L'add-on dichiara, il nucleo esegue e disegna: nessuna ricetta porta il codice che riconosce, e nessuna disegna un
//! campo che chiede un codice o una chiave.

use crate::parola;
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use regex::Regex;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{mpsc, oneshot};

use crate::processi::comando_tokio;
use crate::recipe::{LoginKind, LoginMethod, Recipe};

/// Quello che la finestra «Collega» riceve mentre il login va avanti.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LoginEvent {
    /// Il link della pagina d'accesso, intero: Reasonance lo apre con un pulsante, mai come testo da copiare a mano.
    Link { url: String },
    /// La CLI aspetta il codice che la pagina d'accesso ha mostrato.
    CodeRequested,
    /// Una riga scritta dalla CLI: serve a dire «non riuscito» con le sue parole.
    Line { text: String },
    /// Il comando è finito: 0 = fatto.
    Exit { code: Option<i32> },
}

/// Un login dura al massimo questo: oltre, il processo si chiude da solo (nessuna CLI resta appesa per sempre).
const DURATA_MASSIMA: Duration = Duration::from_secs(15 * 60);

static PROSSIMO_ID: AtomicU64 = AtomicU64::new(1);

// ── Riconoscere il link e la richiesta del codice ──

/// Riconosce nel flusso della CLI il link e la richiesta del codice. Lavora a pezzi, perché la richiesta arriva SENZA a
/// capo: la CLI aspetta sulla stessa riga («Paste code here if prompted > »).
pub(crate) struct Rilevatore {
    richiesta: Option<Regex>,
    link: Regex,
    colori: Regex,
    link_visto: bool,
    richiesta_vista: bool,
    resto: String,
}

impl Rilevatore {
    pub(crate) fn new(richiesta: Option<&str>) -> Result<Self, String> {
        let richiesta = richiesta
            .map(|r| Regex::new(&format!("(?i){r}")).map_err(|e| e.to_string()))
            .transpose()?;
        Ok(Self {
            richiesta,
            link: Regex::new(r#"https://[^\s"'<>]+"#).expect("regex del link"),
            colori: Regex::new(r"\x1b\[[0-9;?]*[A-Za-z]").expect("regex dei colori"),
            link_visto: false,
            richiesta_vista: false,
            resto: String::new(),
        })
    }

    /// Un pezzo di ciò che la CLI ha scritto → gli eventi che ne seguono.
    pub(crate) fn push(&mut self, pezzo: &str) -> Vec<LoginEvent> {
        let mut eventi = Vec::new();
        self.resto.push_str(&self.colori.replace_all(pezzo, ""));
        while let Some(i) = self.resto.find('\n') {
            let riga: String = self.resto[..i].trim_end_matches('\r').to_string();
            self.resto.drain(..=i);
            self.riga(&riga, &mut eventi);
        }
        // la richiesta senza a capo: la si cerca anche nella riga ancora aperta
        if !self.richiesta_vista
            && self.richiesta.as_ref().is_some_and(|r| r.is_match(&self.resto))
        {
            self.richiesta_vista = true;
            eventi.push(LoginEvent::CodeRequested);
        }
        eventi
    }

    /// La fine del flusso: l'ultima riga senza a capo conta come le altre.
    pub(crate) fn fine(&mut self) -> Vec<LoginEvent> {
        let mut eventi = Vec::new();
        let riga = std::mem::take(&mut self.resto);
        self.riga(riga.trim_end_matches('\r'), &mut eventi);
        eventi
    }

    fn riga(&mut self, riga: &str, eventi: &mut Vec<LoginEvent>) {
        if !self.link_visto
            && let Some(m) = self.link.find(riga)
        {
            self.link_visto = true;
            eventi.push(LoginEvent::Link { url: m.as_str().to_string() });
        }
        if !self.richiesta_vista && self.richiesta.as_ref().is_some_and(|r| r.is_match(riga)) {
            self.richiesta_vista = true;
            eventi.push(LoginEvent::CodeRequested);
        }
        let testo = riga.trim();
        if !testo.is_empty() {
            eventi.push(LoginEvent::Line { text: testo.chars().take(400).collect() });
        }
    }
}

// ── I login in corso ──

pub(crate) struct Sessione {
    ingresso: mpsc::UnboundedSender<String>,
    stop: Option<oneshot::Sender<()>>,
}

#[derive(Default)]
pub struct LoginState(Arc<Mutex<HashMap<String, Sessione>>>);

/// Lancia il comando di login e ne segue il flusso. Separata dal comando Tauri per le prove (un finto programma).
pub(crate) fn avvia(
    programma: &str,
    args: &[String],
    ambiente: &[(String, String)],
    richiesta: Option<&str>,
    stato: Arc<Mutex<HashMap<String, Sessione>>>,
    eventi: impl Fn(LoginEvent) + Send + Sync + 'static,
) -> Result<String, String> {
    let rilevatore = Arc::new(Mutex::new(Rilevatore::new(richiesta)?));
    // un gruppo di processi suo: annullare abbatte anche i figli della CLI, che se no tengono aperta l'uscita
    let mut cmd = crate::processi::comando_tokio_albero(programma);
    cmd.args(args)
        .envs(ambiente.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut figlio = cmd.spawn().map_err(|e| parola!("rust_login_non_lancio", programma = programma, e = e))?;
    let mut stdin = figlio.stdin.take().ok_or("niente stdin")?;
    let stdout = figlio.stdout.take().ok_or("niente stdout")?;
    let stderr = figlio.stderr.take().ok_or("niente stderr")?;
    let eventi: Arc<dyn Fn(LoginEvent) + Send + Sync> = Arc::new(eventi);

    let id = format!("login-{}", PROSSIMO_ID.fetch_add(1, Ordering::Relaxed));
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let (stop_tx, stop_rx) = oneshot::channel::<()>();
    stato.lock().unwrap().insert(id.clone(), Sessione { ingresso: tx, stop: Some(stop_tx) });

    // il codice incollato arriva alla CLI come una riga sul suo stdin
    tokio::spawn(async move {
        while let Some(riga) = rx.recv().await {
            if stdin.write_all(format!("{riga}\n").as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                break;
            }
        }
    });

    let leggi = |mut sorgente: Box<dyn tokio::io::AsyncRead + Unpin + Send>| {
        let rilevatore = rilevatore.clone();
        let eventi = eventi.clone();
        tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            loop {
                match sorgente.read(&mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let pezzo = String::from_utf8_lossy(&buf[..n]).into_owned();
                        let nuovi = rilevatore.lock().unwrap().push(&pezzo);
                        for e in nuovi {
                            eventi(e);
                        }
                    }
                }
            }
        })
    };
    let fuori = leggi(Box::new(stdout));
    let errori = leggi(Box::new(stderr));

    let id_fine = id.clone();
    tokio::spawn(async move {
        let uscito = tokio::select! {
            s = figlio.wait() => Some(s.ok().and_then(|s| s.code())),
            _ = stop_rx => None,
            _ = tokio::time::sleep(DURATA_MASSIMA) => None,
        };
        let codice = match uscito {
            Some(c) => c,
            None => {
                crate::processi::abbatti_albero(figlio);
                None
            }
        };
        let _ = fuori.await;
        let _ = errori.await;
        for e in rilevatore.lock().unwrap().fine() {
            eventi(e);
        }
        stato.lock().unwrap().remove(&id_fine);
        eventi(LoginEvent::Exit { code: codice });
    });
    Ok(id)
}

#[tauri::command]
pub async fn cli_login_start(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    cli: String,
    method: String,
    profile: Option<String>,
    on_event: Channel<LoginEvent>,
    state: State<'_, LoginState>,
) -> Result<String, String> {
    crate::webview_guard::ensure_main(&webview)?;
    let ricetta = crate::recipe::get(&cli)?;
    let m = ricetta.login_method(&method)?;
    if !matches!(m.kind, LoginKind::LinkCode | LoginKind::LinkWait) {
        return Err(parola!("rust_login_non_e_link", method = method));
    }
    let programma = crate::claude::resolve_program(&ricetta.binary).await;
    // collegare un account aggiunto (#373): il login scrive nella cartella di quell'account, non in quella di sempre
    let ambiente = crate::profili::ambiente_per(&app, &cli, profile.as_deref()).await?;
    avvia(&programma, &m.args, &ambiente, m.code_prompt.as_deref(), state.0.clone(), move |e| {
        let _ = on_event.send(e);
    })
}

/// Il codice che la persona ha incollato, alla CLI che lo aspetta.
#[tauri::command]
pub fn cli_login_answer(
    webview: tauri::Webview,
    id: String,
    text: String,
    state: State<'_, LoginState>,
) -> Result<(), String> {
    crate::webview_guard::ensure_main(&webview)?;
    let testo = text.trim();
    if testo.is_empty() || testo.contains('\n') || testo.len() > 4096 {
        return Err(parola!("rust_login_codice_una_riga"));
    }
    let mappa = state.0.lock().unwrap();
    let s = mappa.get(&id).ok_or_else(|| parola!("rust_login_non_in_corso"))?;
    s.ingresso.send(testo.to_string()).map_err(|_| parola!("rust_login_non_in_corso"))
}

#[tauri::command]
pub fn cli_login_cancel(webview: tauri::Webview, id: String, state: State<'_, LoginState>) -> Result<(), String> {
    crate::webview_guard::ensure_main(&webview)?;
    if let Some(s) = state.0.lock().unwrap().get_mut(&id)
        && let Some(stop) = s.stop.take()
    {
        let _ = stop.send(());
    }
    Ok(())
}

// ── La chiave ──

/// Ciò che il portachiavi tiene per una CLI: la chiave e la scelta fatta (fornitore, regione).
#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct ChiaveSalvata {
    pub method: String,
    pub key: String,
    #[serde(default)]
    pub choice: Option<String>,
}

fn voce_portachiavi(cli: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(crate::api_transport::key::KEYCHAIN_SERVICE, &format!("cli-{cli}")).map_err(|e| e.to_string())
}

fn leggi_chiave(cli: &str) -> Option<ChiaveSalvata> {
    let voce = voce_portachiavi(cli).ok()?;
    let grezza = voce.get_password().ok()?;
    serde_json::from_str(&grezza).ok()
}

/// Le variabili e gli argomenti da aggiungere al lancio (variabili, argomenti).
pub(crate) type AggiunteDiLancio = (Vec<(String, String)>, Vec<String>);

/// Le variabili e gli argomenti da aggiungere al lancio quando la chiave è tenuta dall'host. Funzione pura.
pub(crate) fn componi_chiave(m: &LoginMethod, s: &ChiaveSalvata) -> Option<AggiunteDiLancio> {
    let k = m.key.as_ref().filter(|k| k.via == "env")?;
    let nome = k.env.as_ref()?;
    let mut env = vec![(nome.clone(), s.key.clone())];
    if !k.choices.is_empty() {
        let scelta = k.choices.iter().find(|c| Some(&c.id) == s.choice.as_ref())?;
        env.extend(scelta.env.iter().map(|(a, b)| (a.clone(), b.clone())));
    }
    Some((env, k.launch_args.clone()))
}

/// Per il lancio della chat e per il controllo dell'accesso: la chiave tenuta dall'host per questa CLI, se c'è.
pub(crate) fn ambiente_della_chiave(r: &Recipe) -> AggiunteDiLancio {
    let Some(m) = r.env_key_method() else { return (Vec::new(), Vec::new()) };
    leggi_chiave(&r.cli_id)
        .filter(|s| s.method == m.id)
        .and_then(|s| componi_chiave(m, &s))
        .unwrap_or_default()
}

/// Una chiave dalla finestra «Collega»: data al comando della CLI (`stdin`), o tenuta nel portachiavi (`env`).
#[tauri::command]
pub async fn cli_login_key(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    cli: String,
    method: String,
    key: String,
    choice: Option<String>,
    profile: Option<String>,
) -> Result<(), String> {
    crate::webview_guard::ensure_main(&webview)?;
    let ricetta = crate::recipe::get(&cli)?;
    let m = ricetta.login_method(&method)?;
    let k = m
        .key
        .as_ref()
        .filter(|_| m.kind == LoginKind::ApiKey)
        .ok_or_else(|| parola!("rust_login_non_e_chiave"))?;
    let ambiente = crate::profili::ambiente_per(&app, &cli, profile.as_deref()).await?;
    // la chiave tenuta dal portachiavi vale per l'AI intera, non per un suo account (#373): per un account aggiunto la
    // chiave la tiene la CLI, nella cartella di quell'account (`via: stdin`)
    if !ambiente.is_empty() && k.via != "stdin" {
        return Err(parola!("rust_login_chiave_vale_per_tutta_l_ai"));
    }
    let chiave = key.trim().to_string();
    if chiave.is_empty() || chiave.contains(char::is_whitespace) {
        return Err(parola!("rust_login_chiave_una_parola"));
    }
    if k.via == "stdin" {
        let programma = crate::claude::resolve_program(&ricetta.binary).await;
        let mut cmd = comando_tokio(&programma);
        cmd.args(&m.args)
            .envs(ambiente.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let mut figlio = cmd.spawn().map_err(|e| e.to_string())?;
        if let Some(mut ingresso) = figlio.stdin.take() {
            ingresso.write_all(format!("{chiave}\n").as_bytes()).await.map_err(|e| e.to_string())?;
        }
        let uscita = tokio::time::timeout(Duration::from_secs(60), figlio.wait_with_output())
            .await
            .map_err(|_| parola!("rust_login_cli_non_risponde"))?
            .map_err(|e| e.to_string())?;
        if uscita.status.success() {
            return Ok(());
        }
        let testo = String::from_utf8_lossy(&uscita.stderr).to_string() + &String::from_utf8_lossy(&uscita.stdout);
        return Err(testo
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or(parola!("rust_login_chiave_non_accettata").as_str())
            .trim()
            .to_string());
    }
    if !k.choices.is_empty() && !k.choices.iter().any(|c| Some(&c.id) == choice.as_ref()) {
        return Err(parola!("rust_login_scegli_fornitore"));
    }
    let salvata = ChiaveSalvata { method: m.id.clone(), key: chiave, choice };
    let json = serde_json::to_string(&salvata).map_err(|e| e.to_string())?;
    voce_portachiavi(&cli)?.set_password(&json).map_err(|e| e.to_string())
}

/// Dimentica la chiave tenuta per una CLI.
#[tauri::command]
pub fn cli_key_forget(webview: tauri::Webview, cli: String) -> Result<(), String> {
    crate::webview_guard::ensure_main(&webview)?;
    crate::recipe::get(&cli)?;
    match voce_portachiavi(&cli)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

// ── Il terminale ──

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Sistema {
    Linux,
    MacOs,
    Windows,
}

/// Un argomento per la shell POSIX, tra apici se serve.
fn tra_apici(a: &str) -> String {
    if !a.is_empty() && a.chars().all(|c| c.is_ascii_alphanumeric() || "-_./=:@".contains(c)) {
        a.to_string()
    } else {
        format!("'{}'", a.replace('\'', r"'\''"))
    }
}

/// Quale terminale aprire, e come, perché esegua `programma args`. Funzione pura: `c'è` dice quali programmi ci sono.
/// Ordine e flag dalla ricerca del 04/11/2026 (man page ufficiali; lo stesso schema di VS Code).
pub(crate) fn comando_terminale(
    sistema: Sistema,
    c_e: impl Fn(&str) -> bool,
    programma: &str,
    args: &[String],
) -> Option<(String, Vec<String>)> {
    let tutto: Vec<String> = std::iter::once(programma.to_string()).chain(args.iter().cloned()).collect();
    match sistema {
        Sistema::Linux => {
            // (terminale, argomenti prima del comando)
            let candidati: [(&str, &[&str]); 10] = [
                ("xdg-terminal-exec", &[]),
                ("x-terminal-emulator", &["-e"]),
                ("gnome-terminal", &["--"]),
                ("ptyxis", &["--"]),
                ("konsole", &["-e"]),
                ("kitty", &[]),
                ("alacritty", &["-e"]),
                ("foot", &[]),
                ("wezterm", &["start", "--"]),
                ("xterm", &["-e"]),
            ];
            candidati.iter().find(|(t, _)| c_e(t)).map(|(t, prima)| {
                let mut a: Vec<String> = prima.iter().map(|s| s.to_string()).collect();
                a.extend(tutto.clone());
                (t.to_string(), a)
            })
        }
        Sistema::MacOs => {
            let riga = tutto.iter().map(|a| tra_apici(a)).collect::<Vec<_>>().join(" ");
            let per_applescript = riga.replace('\\', r"\\").replace('"', "\\\"");
            Some((
                "osascript".into(),
                vec![
                    "-e".into(),
                    format!("tell application \"Terminal\" to do script \"{per_applescript}\""),
                    "-e".into(),
                    "tell application \"Terminal\" to activate".into(),
                ],
            ))
        }
        Sistema::Windows => {
            if c_e("wt") {
                Some(("wt".into(), tutto))
            } else {
                let mut a: Vec<String> = ["/c", "start", "", "cmd", "/k"].iter().map(|s| s.to_string()).collect();
                a.extend(tutto);
                Some(("cmd".into(), a))
            }
        }
    }
}

/// Apre il terminale del sistema col comando di login della CLI. Non aspetta: quando la persona ha finito, è
/// l'interfaccia a ricontrollare l'accesso (i terminali a istanza unica ritornano subito, aspettarli non dice niente).
#[tauri::command]
pub async fn cli_login_terminal(
    webview: tauri::Webview,
    cli: String,
    method: String,
    profile: Option<String>,
) -> Result<(), String> {
    crate::webview_guard::ensure_main(&webview)?;
    // un terminale aperto dal sistema non eredita la cartella di un account aggiunto (#373): non lo si finge. Nessuna delle
    // CLI che hanno più account (Claude, Codex) lo chiede; una che lo chiedesse avrebbe bisogno del suo passo.
    if profile.as_deref().is_some_and(|p| !p.is_empty()) {
        return Err(parola!("rust_login_terminale_account"));
    }
    let ricetta = crate::recipe::get(&cli)?;
    let m = ricetta.login_method(&method)?;
    if m.kind != LoginKind::Terminal {
        return Err(parola!("rust_login_non_e_terminale", method = method));
    }
    let programma = crate::claude::resolve_program(&ricetta.binary).await;
    let sistema = if cfg!(windows) {
        Sistema::Windows
    } else if cfg!(target_os = "macos") {
        Sistema::MacOs
    } else {
        Sistema::Linux
    };
    let finder = if cfg!(windows) { "where" } else { "which" };
    let mut presenti = std::collections::HashSet::new();
    for t in ["xdg-terminal-exec", "x-terminal-emulator", "gnome-terminal", "ptyxis", "konsole", "kitty", "alacritty", "foot", "wezterm", "xterm", "wt"] {
        if comando_tokio(finder).arg(t).stdout(Stdio::null()).stderr(Stdio::null()).status().await.is_ok_and(|s| s.success()) {
            presenti.insert(t);
        }
    }
    let (terminale, args) = comando_terminale(sistema, |t| presenti.contains(t), &programma, &m.args)
        .ok_or_else(|| parola!("rust_login_nessun_terminale"))?;
    comando_tokio(&terminale)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| parola!("rust_login_non_apro_terminale", terminale = terminale, e = e))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tutti(r: &mut Rilevatore, pezzi: &[&str]) -> Vec<LoginEvent> {
        let mut v: Vec<LoginEvent> = pezzi.iter().flat_map(|p| r.push(p)).collect();
        v.extend(r.fine());
        v
    }

    fn senza_righe(v: Vec<LoginEvent>) -> Vec<LoginEvent> {
        v.into_iter().filter(|e| !matches!(e, LoginEvent::Line { .. })).collect()
    }

    // Le uscite VERE del 04/11/2026 (cartelle vuote, codici finti), accorciate nei link.

    #[test]
    fn claude_link_e_richiesta_senza_a_capo() {
        let mut r = Rilevatore::new(Some("Paste code here")).unwrap();
        let v = senza_righe(tutti(
            &mut r,
            &[
                "Opening browser to sign in…\nIf the browser didn't open, visit: https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c&state=x\n",
                "Paste code here if prompted > ",
            ],
        ));
        assert_eq!(
            v,
            vec![
                LoginEvent::Link { url: "https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c&state=x".into() },
                LoginEvent::CodeRequested
            ]
        );
    }

    #[test]
    fn il_link_arriva_intero_anche_spezzato_fra_due_pezzi() {
        let mut r = Rilevatore::new(None).unwrap();
        let v = senza_righe(tutti(&mut r, &["Please open the following URL:\n  https://qoder.com/device/select", "Accounts?challenge=2REO&nonce=4ea5\n\nWaiting for browser authorization...\n"]));
        assert_eq!(v, vec![LoginEvent::Link { url: "https://qoder.com/device/selectAccounts?challenge=2REO&nonce=4ea5".into() }]);
    }

    #[test]
    fn codex_il_server_locale_non_e_il_link() {
        let mut r = Rilevatore::new(None).unwrap();
        let v = senza_righe(tutti(&mut r, &["Starting local login server on http://localhost:1455.\nIf your browser did not open, navigate to this URL to authenticate:\n\nhttps://auth.openai.com/oauth/authorize?response_type=code&client_id=app_EMo\n"]));
        assert_eq!(v, vec![LoginEvent::Link { url: "https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_EMo".into() }]);
    }

    #[test]
    fn antigravity_acp_login_e_i_colori_non_disturbano() {
        let mut r = Rilevatore::new(Some("paste the authorization code")).unwrap();
        let v = senza_righe(tutti(&mut r, &["\x1b[1mOpen this link in a browser to log in with Google:\x1b[0m\n  https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=1071\nThen paste the authorization code, or the full URL of the page you land on, and press Enter: "]));
        assert_eq!(v, vec![LoginEvent::Link { url: "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=1071".into() }, LoginEvent::CodeRequested]);
    }

    #[test]
    fn le_righe_restano_per_dire_non_riuscito_con_le_parole_della_cli() {
        let mut r = Rilevatore::new(Some("Paste code here")).unwrap();
        let v = tutti(&mut r, &["Login failed: That code wasn't accepted. It may be incomplete, expired"]);
        assert!(v.contains(&LoginEvent::Line { text: "Login failed: That code wasn't accepted. It may be incomplete, expired".into() }));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn il_codice_incollato_arriva_alla_cli_e_il_login_finisce() {
        let stato: Arc<Mutex<HashMap<String, Sessione>>> = Arc::default();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let script = "echo 'visit: https://example.com/login?x=1'; printf 'Paste code here > '; read c; echo \"codice $c\"; exit 0";
        let id = avvia("sh", &["-c".into(), script.into()], &[], Some("Paste code here"), stato.clone(), move |e| {
            let _ = tx.send(e);
        })
        .unwrap();
        let mut visti = Vec::new();
        while let Some(e) = rx.recv().await {
            if e == LoginEvent::CodeRequested {
                stato.lock().unwrap().get(&id).unwrap().ingresso.send("abc-123".into()).unwrap();
            }
            let fine = matches!(e, LoginEvent::Exit { .. });
            visti.push(e);
            if fine {
                break;
            }
        }
        assert!(visti.contains(&LoginEvent::Link { url: "https://example.com/login?x=1".into() }));
        assert!(visti.contains(&LoginEvent::Line { text: "Paste code here > codice abc-123".into() }) || visti.contains(&LoginEvent::Line { text: "codice abc-123".into() }));
        assert_eq!(visti.last(), Some(&LoginEvent::Exit { code: Some(0) }));
        assert!(stato.lock().unwrap().is_empty(), "finito, il login esce dalla mappa");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn annullare_ferma_la_cli() {
        let stato: Arc<Mutex<HashMap<String, Sessione>>> = Arc::default();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let id = avvia("sh", &["-c".into(), "echo 'https://example.com/x'; sleep 30".into()], &[], None, stato.clone(), move |e| {
            let _ = tx.send(e);
        })
        .unwrap();
        while let Some(e) = rx.recv().await {
            if matches!(e, LoginEvent::Link { .. }) {
                let s = stato.lock().unwrap().get_mut(&id).unwrap().stop.take().unwrap();
                s.send(()).unwrap();
            }
            if let LoginEvent::Exit { code } = e {
                assert_eq!(code, None, "ucciso, non finito da solo");
                break;
            }
        }
    }

    /// Le CLI vere, a costo zero: cartella personale vuota e temporanea, codice finto, nessun messaggio ai modelli.
    /// Servono le CLI installate e la rete: `cargo test login::tests::dal_vivo -- --ignored`.
    #[cfg(unix)]
    async fn dal_vivo(binario: &str, args: &[&str], richiesta: Option<&str>, codice: Option<&str>) -> Vec<LoginEvent> {
        let casa = std::env::temp_dir().join(format!("reasonance-login-{binario}-{}", std::process::id()));
        std::fs::create_dir_all(&casa).unwrap();
        let c = casa.to_string_lossy().to_string();
        let ambiente = vec![
            ("HOME".to_string(), c.clone()),
            ("CLAUDE_CONFIG_DIR".to_string(), format!("{c}/.claude")),
            ("XDG_CONFIG_HOME".to_string(), format!("{c}/.config")),
            ("BROWSER".to_string(), "/bin/true".to_string()),
            ("NO_BROWSER".to_string(), "true".to_string()),
            ("DISPLAY".to_string(), String::new()),
            ("WAYLAND_DISPLAY".to_string(), String::new()),
        ];
        let programma = crate::claude::resolve_program(binario).await;
        let stato: Arc<Mutex<HashMap<String, Sessione>>> = Arc::default();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        let id = avvia(&programma, &args, &ambiente, richiesta, stato.clone(), move |e| {
            let _ = tx.send(e);
        })
        .unwrap();
        let mut visti = Vec::new();
        while let Ok(Some(e)) = tokio::time::timeout(Duration::from_secs(40), rx.recv()).await {
            match (&e, codice) {
                (LoginEvent::CodeRequested, Some(cod)) => {
                    stato.lock().unwrap().get(&id).unwrap().ingresso.send(cod.into()).unwrap();
                }
                (LoginEvent::Link { .. }, None) => {
                    if let Some(s) = stato.lock().unwrap().get_mut(&id).and_then(|s| s.stop.take()) {
                        let _ = s.send(());
                    }
                }
                _ => {}
            }
            let fine = matches!(e, LoginEvent::Exit { .. });
            visti.push(e);
            if fine {
                break;
            }
        }
        let _ = std::fs::remove_dir_all(&casa);
        visti
    }

    #[cfg(unix)]
    #[tokio::test]
    #[ignore]
    async fn dal_vivo_claude_codice_finto() {
        let v = dal_vivo("claude", &["auth", "login"], Some("Paste code here"), Some("codice-finto#stato")).await;
        assert!(v.iter().any(|e| matches!(e, LoginEvent::Link { url } if url.starts_with("https://claude.com/"))), "{v:?}");
        assert!(v.contains(&LoginEvent::CodeRequested));
        assert!(v.iter().any(|e| matches!(e, LoginEvent::Line { text } if text.contains("wasn't accepted"))), "{v:?}");
        assert_eq!(v.last(), Some(&LoginEvent::Exit { code: Some(1) }));
    }

    #[cfg(unix)]
    #[tokio::test]
    #[ignore]
    async fn dal_vivo_antigravity_codice_finto() {
        let agy = format!("{}/.local/bin/agy", std::env::var("HOME").unwrap());
        let v = dal_vivo(&agy, &["acp", "--login"], Some("paste the authorization code"), Some("codice-finto")).await;
        assert!(v.iter().any(|e| matches!(e, LoginEvent::Link { url } if url.starts_with("https://accounts.google.com/") && url.len() > 600)), "{v:?}");
        assert!(v.contains(&LoginEvent::CodeRequested));
        assert!(v.iter().any(|e| matches!(e, LoginEvent::Line { text } if text.contains("invalid_grant") || text.contains("Malformed"))), "{v:?}");
        assert_eq!(v.last(), Some(&LoginEvent::Exit { code: Some(1) }));
    }

    #[cfg(unix)]
    #[tokio::test]
    #[ignore]
    async fn dal_vivo_qoder_link_poi_annullato() {
        let v = dal_vivo("qodercli", &["login"], None, None).await;
        assert!(v.iter().any(|e| matches!(e, LoginEvent::Link { url } if url.starts_with("https://qoder.com/"))), "{v:?}");
        assert_eq!(v.last(), Some(&LoginEvent::Exit { code: None }), "annullato da noi");
    }

    #[test]
    fn la_chiave_di_qwen_diventa_variabili_e_argomenti_di_lancio() {
        let r = crate::recipe::get("qwen").unwrap();
        let m = r.env_key_method().expect("qwen ha la chiave tenuta dall'host");
        let s = ChiaveSalvata { method: m.id.clone(), key: "sk-sp-123".into(), choice: Some("internazionale".into()) };
        let (env, args) = componi_chiave(m, &s).unwrap();
        assert!(env.contains(&("OPENAI_API_KEY".into(), "sk-sp-123".into())));
        assert!(env.contains(&("OPENAI_BASE_URL".into(), "https://coding-intl.dashscope.aliyuncs.com/v1".into())));
        assert!(env.iter().any(|(k, _)| k == "OPENAI_MODEL"));
        assert_eq!(args, vec!["--auth-type".to_string(), "openai".into()]);
        // una scelta che la ricetta non ha: niente lancio a metà
        let sbagliata = ChiaveSalvata { choice: Some("marte".into()), ..s };
        assert!(componi_chiave(m, &sbagliata).is_none());
        // codex tiene la chiave da sé (stdin): l'host non passa niente
        assert!(crate::recipe::get("codex").unwrap().env_key_method().is_none());
    }

    #[test]
    fn il_terminale_giusto_per_ogni_sistema() {
        let args = vec!["auth".to_string(), "login".into()];
        let (t, a) = comando_terminale(Sistema::Linux, |t| t == "gnome-terminal" || t == "xterm", "/usr/bin/opencode", &args).unwrap();
        assert_eq!((t.as_str(), a), ("gnome-terminal", vec!["--".to_string(), "/usr/bin/opencode".into(), "auth".into(), "login".into()]));
        let (t, _) = comando_terminale(Sistema::Linux, |t| t == "xdg-terminal-exec" || t == "xterm", "opencode", &args).unwrap();
        assert_eq!(t, "xdg-terminal-exec", "lo standard emergente prima di tutti");
        assert!(comando_terminale(Sistema::Linux, |_| false, "opencode", &args).is_none());
        let (t, a) = comando_terminale(Sistema::MacOs, |_| false, "/opt/homebrew/bin/opencode", &args).unwrap();
        assert_eq!(t, "osascript");
        assert!(a[1].contains("do script \"/opt/homebrew/bin/opencode auth login\""), "{a:?}");
        let (_, a) = comando_terminale(Sistema::MacOs, |_| false, "/Users/a b/opencode", &[]).unwrap();
        assert!(a[1].contains("'/Users/a b/opencode'"), "gli spazi tra apici: {a:?}");
        let (t, a) = comando_terminale(Sistema::Windows, |t| t == "wt", "C:\\opencode.cmd", &args).unwrap();
        assert_eq!((t.as_str(), a[0].as_str()), ("wt", "C:\\opencode.cmd"));
        let (t, a) = comando_terminale(Sistema::Windows, |_| false, "C:\\opencode.cmd", &args).unwrap();
        assert_eq!(t, "cmd");
        assert_eq!(&a[..5], &["/c", "start", "", "cmd", "/k"]);
    }
}
