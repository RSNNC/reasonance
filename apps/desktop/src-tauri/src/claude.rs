//! Rilevamento e accesso delle CLI agentiche (FR1.1, #209 multi-CLI, #351).
//!
//! Strategia: non leggiamo mai le credenziali su disco — interroghiamo la CLI con
//! comandi NON interattivi e senza chiamate a pagamento (nessun messaggio al modello):
//!   - `<cli> --version` → installata? + versione (stessa chiamata per tutte e sei)
//!   - [`cli_access`]    → ha l'accesso? Un comando per CLI, deciso dalla CLI stessa
//!     (vedi [`comando_accesso`]): così «pronta» vuol dire «risponde», non «è installata».
//!   - [`cli_models`]    → i suoi modelli (#350).
//!
//! Che cosa chiedere a ciascuna CLI e come leggerne la risposta lo dice la sua RICETTA (#296 F1, `recipe.rs`): qui ci
//! sono i meccanismi, uguali per tutte, e i lettori, chiamati per nome.

use crate::parola;
use crate::processi::comando_tokio;
use serde::Serialize;
use serde_json::Value;
use std::process::Stdio;
use std::time::Duration;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliDetect {
    pub installed: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    /// La versione minima della ricetta, se la dice (#378).
    pub min_version: Option<String>,
    /// Installata, ma più vecchia della minima: non si lancia (#378, `versione.rs`).
    pub too_old: bool,
}

/// L'esito del controllo dell'accesso di UNA CLI (#351), uguale per tutte e sei.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CliAccess {
    /// L'accesso c'è: la CLI può rispondere adesso.
    pub ready: bool,
    /// Quando no, perché: la frase della CLI così com'è (in inglese), o «timeout». Serve alla
    /// spiegazione di «Collega» e a capire un controllo che sbaglia.
    pub detail: Option<String>,
}

impl CliAccess {
    fn si() -> Self {
        Self {
            ready: true,
            detail: None,
        }
    }
    fn no(detail: Option<String>) -> Self {
        Self {
            ready: false,
            detail,
        }
    }
}

/// Quello che il comando di controllo ha detto: codice d'uscita (`None` = ucciso), stdout, stderr.
struct Uscita {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

/// Il comando che chiede a una CLI se ha l'accesso, **senza spendere**: nessuno manda un messaggio
/// al modello. Lo dice la ricetta (`access.args`, #296 F1). Quelli di oggi, verificati dal vivo il
/// 03/11/2026 su claude 2.1, codex-cli 0.166.0, qodercli 1.0.46, opencode 1.17.13, qwen 0.19.9, e il
/// 05/11/2026 su agy 1.5.0 (con cartelle vuote per i casi «senza accesso»):
///
/// - **claude** `auth status --json` → `loggedIn`.
/// - **codex** `login status` → uscita 0 se le credenziali ci sono, 1 se no (il testo cambia fra
///   versioni: vale il codice).
/// - **qoder** `status -o json` → `logged_in`. Passa dalla rete (rinnova il token): 1-4 s.
/// - **opencode** `models` → pronta se elenca almeno un modello. Senza credenziali opencode offre
///   comunque i suoi modelli gratuiti, quindi «nessun accesso» non vuol dire «non risponde».
/// - **antigravity** `models` → uscita 0 con l'elenco dei modelli, 1 con «Please sign in to view available
///   models.» (0,3 s senza accesso; con l'account vero una segnalazione di terzi dice 16-60 s: da misurare, #359).
/// - **qwen** non ha più un comando di stato (`qwen auth` è stato tolto ed esce 0 con un avviso):
///   in `stream-json` con l'ingresso chiuso il suo controllo, se manca l'accesso, risponde con un
///   `result` d'errore («No auth type is selected», «Qwen OAuth free tier was discontinued…») a
///   zero token; con l'accesso esce pulita senza dire niente.
fn comando_accesso(cli: &str) -> Option<&'static [String]> {
    crate::recipe::get(cli)
        .ok()?
        .access
        .as_ref()
        .map(|a| a.args.as_slice())
}

/// Una chiave nell'ambiente che vale come accesso anche se il comando di controllo non la guarda:
/// `codex login status` ignora `CODEX_API_KEY`, che `codex exec` invece usa; il token personale di
/// Qoder vince sul login (documentazione Qoder).
fn chiave_nell_ambiente(cli: &str, env: impl Fn(&str) -> Option<String>) -> bool {
    let Some(access) = crate::recipe::get(cli).ok().and_then(|r| r.access.as_ref()) else {
        return false;
    };
    access
        .env_keys
        .iter()
        .any(|k| env(k).is_some_and(|v| !v.trim().is_empty()))
}

/// L'ultima riga che dice qualcosa, senza i colori del terminale e non più lunga di 300 caratteri.
fn ultima_riga(testo: &str) -> Option<String> {
    let mut pulito = String::with_capacity(testo.len());
    let mut it = testo.chars().peekable();
    while let Some(c) = it.next() {
        // le sequenze ANSI `ESC [ … lettera`
        if c == '\u{1b}' && it.peek() == Some(&'[') {
            it.next();
            for d in it.by_ref() {
                if d.is_ascii_alphabetic() {
                    break;
                }
            }
            continue;
        }
        pulito.push(c);
    }
    pulito
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .last()
        .map(|l| l.chars().take(300).collect())
}

/// Il verdetto, dato quello che ha detto il comando di [`comando_accesso`]. Il lettore lo sceglie la ricetta
/// (`access.reader`, #296 F1): quattro lettori, scritti qui una volta, al posto di un ramo per CLI. Funzione pura: le
/// uscite vere delle sei CLI stanno nei test, gli stessi di quando c'era un ramo per CLI.
fn verdetto(cli: &str, u: &Uscita) -> CliAccess {
    use crate::recipe::AccessReader as L;
    let perche = || ultima_riga(&u.stderr).or_else(|| ultima_riga(&u.stdout));
    let Some(a) = crate::recipe::get(cli).ok().and_then(|r| r.access.as_ref()) else {
        return CliAccess::no(None);
    };
    match a.reader {
        // claude `loggedIn`, qoder `logged_in` (che esce 0 anche senza login: fa fede il campo)
        L::JsonFlag => {
            let v: Value = serde_json::from_str(u.stdout.trim()).unwrap_or(Value::Null);
            let campo = a.field.as_deref().unwrap_or_default();
            match v.get(campo).and_then(Value::as_bool) {
                Some(true) => CliAccess::si(),
                Some(false) => CliAccess::no(Some("not logged in".into())),
                None => CliAccess::no(perche().or_else(|| Some("not logged in".into()))),
            }
        }
        // codex `login status` (vale il codice, il testo cambia fra versioni); agy `models` (0 = l'accesso c'è)
        L::ExitCode => {
            let pronti = a.ready_codes.as_deref().unwrap_or(&[0]);
            match u.code {
                Some(c) if pronti.contains(&c) => CliAccess::si(),
                _ => CliAccess::no(perche()),
            }
        }
        // opencode `models`: senza credenziali offre comunque i suoi modelli gratuiti, quindi risponde
        L::ListsLines => {
            if u.code == Some(0) && u.stdout.lines().any(|l| !l.trim().is_empty()) {
                CliAccess::si()
            } else {
                CliAccess::no(perche().or_else(|| Some("no models".into())))
            }
        }
        // qwen: in stream-json a ingresso chiuso, il `result` d'errore dice che manca l'accesso
        L::StreamJsonResult => {
            let errore = u
                .stdout
                .lines()
                .filter_map(|l| serde_json::from_str::<Value>(l).ok())
                .find(|v| {
                    v.get("type").and_then(Value::as_str) == Some("result")
                        && v.get("is_error").and_then(Value::as_bool) == Some(true)
                });
            match errore {
                Some(v) => CliAccess::no(
                    v.pointer("/error/message")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .or_else(perche),
                ),
                None if u.code == Some(0) => CliAccess::si(),
                None => CliAccess::no(perche()),
            }
        }
    }
}

/// Quanto si aspetta un controllo: Qoder passa dalla rete, e su un PC vecchio una CLI in Node parte
/// in qualche secondo. Oltre, la CLI non risponde: per la chat è come se l'accesso mancasse.
const ATTESA_ACCESSO: Duration = Duration::from_secs(20);

/// Estrae la versione semver dall'output di `--version`: il PRIMO token che inizia con
/// una cifra e contiene un punto — "2.1.195 (Claude Code)" → 2.1.195, ma anche
/// "codex-cli 0.144.1" → 0.144.1 (il primo token NON è la versione, verificato dal vivo).
/// Anche con la «v» davanti («v1.2.3» → 1.2.3), come scrivono alcune CLI (#378).
fn parse_version(stdout: &str) -> Option<String> {
    stdout
        .split_whitespace()
        .map(|t| t.strip_prefix(['v', 'V']).unwrap_or(t))
        .find(|t| t.starts_with(|c: char| c.is_ascii_digit()) && t.contains('.'))
        .map(str::to_string)
}

/// Allowlist delle CLI rilevabili (#209): il nome del binario NON arriva mai libero dal webview. Arriva una chiave,
/// e il binario lo dice la ricetta (#296 F1): il registro delle ricette è l'allowlist.
fn cli_program(cli: &str) -> Result<&'static str, String> {
    crate::recipe::binary_of(cli)
}

/// Estensioni che Windows sa eseguire, in ordine di preferenza (sottoinsieme di PATHEXT).
const WIN_EXE_EXT: [&str; 4] = ["exe", "cmd", "bat", "com"];

/// Sceglie, fra le righe di `where`/`which`, il candidato che il sistema sa DAVVERO eseguire.
///
/// Su Windows `where` stampa **più righe**: npm installa due file per ogni CLI — `<cli>` (lo
/// script POSIX, inutile qui) e `<cli>.cmd` (lo shim vero) — e mette per primo quello **senza
/// estensione**. Prendere la prima riga alla lettera passa a `Command::new` un file che Windows
/// non sa eseguire: la CLI risulta «non installata» e sparisce dal menu (#243). Claude sfuggiva
/// al bug solo perché su Windows è un eseguibile nativo, non uno shim npm.
///
/// Funzione pura (`windows` esplicito) così il caso Windows è testabile anche da Linux.
fn scegli_eseguibile(stdout: &str, windows: bool) -> Option<String> {
    let righe: Vec<&str> = stdout
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if !windows {
        return righe.first().map(|l| l.to_string());
    }
    let rango = |p: &str| -> Option<usize> {
        let ext = std::path::Path::new(p).extension()?.to_str()?.to_ascii_lowercase();
        WIN_EXE_EXT.iter().position(|e| *e == ext)
    };
    righe
        .iter()
        .filter_map(|l| rango(l).map(|k| (k, *l)))
        .min_by_key(|(k, _)| *k)
        .map(|(_, l)| l.to_string())
        // Nessuna riga con estensione eseguibile: meglio la prima che niente (comportamento storico).
        .or_else(|| righe.first().map(|l| l.to_string()))
}

/// Risolve il path di un binario (best-effort, multipiattaforma).
async fn resolve_path(program: &str) -> Option<String> {
    let finder = if cfg!(windows) { "where" } else { "which" };
    let out = comando_tokio(finder).arg(program).output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    scegli_eseguibile(&String::from_utf8_lossy(&out.stdout), cfg!(windows))
}

/// Path completo del binario di una CLI (best-effort, multipiattaforma). Su **Windows** il
/// binario installato da npm è uno shim `<cli>.cmd`: `Command::new("<cli>")` NON lo trova
/// (std non consulta PATHEXT) e la CLI sembrava «non installata». `where` lo trova; restituiamo
/// il path CON estensione, che `Command::new` sa eseguire (std avvolge `.cmd`/`.bat` via cmd.exe
/// dopo il fix CVE-2024-24576). Su Unix equivale alla risoluzione via PATH. Fallback: il nome
/// nudo (comportamento storico) se `where`/`which` non lo trova.
pub async fn resolve_program(program: &str) -> String {
    resolve_path(program)
        .await
        .unwrap_or_else(|| program.to_string())
}

/// Rileva una CLI dall'allowlist: `<cli> --version` + path (stessa forma per tutte).
async fn detect_program(program: &str) -> CliDetect {
    // Prima risolve il path completo (vedi `resolve_program`): decisivo su Windows, dove il nome
    // nudo non basta per gli shim `.cmd`. Usa il path risolto anche per lanciare `--version`.
    let resolved = resolve_path(program).await;
    let exe = resolved.as_deref().unwrap_or(program);
    match comando_tokio(exe).arg("--version").output().await {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            CliDetect {
                installed: true,
                path: resolved,
                version: parse_version(stdout.trim()),
                min_version: None,
                too_old: false,
            }
        }
        // spawn fallito (binario assente) o exit non-zero → non disponibile.
        _ => CliDetect {
            installed: false,
            path: None,
            version: None,
            min_version: None,
            too_old: false,
        },
    }
}

/// Rilevamento multi-CLI (#209): `cli` ∈ allowlist (claude compresa: #296, nessuna
/// CLI ha un comando privato), mai un nome libero.
#[tauri::command]
pub async fn cli_detect(cli: String) -> Result<CliDetect, String> {
    let mut r = detect_program(cli_program(&cli)?).await;
    // la versione minima della ricetta (#378): sotto, la CLI non si lancia, e l'interfaccia lo dice
    if r.installed {
        crate::versione::ricorda(&cli, r.version.clone());
        r.min_version = crate::recipe::get(&cli)?.min_version.clone();
        r.too_old = match (r.version.as_deref(), r.min_version.as_deref()) {
            (Some(v), Some(m)) => crate::versione::troppo_vecchia(v, m),
            _ => false,
        };
    }
    // Solo nel binario diagnostico: serve a capire perché una CLI installata non compare in chat
    // (il rilevamento funziona? il path è quello giusto?). In produzione questa riga non esiste.
    #[cfg(feature = "diagnostica")]
    eprintln!(
        "[cli_detect] {cli} → installed={} path={:?} version={:?}",
        r.installed, r.path, r.version
    );
    Ok(r)
}

/// La versione di una CLI per il controllo al lancio (#378): quella letta dall'ultimo rilevamento, o, se non c'è
/// ancora stato, la si legge adesso (una volta: poi resta ricordata).
pub(crate) async fn versione_per_il_lancio(cli: &str) -> Option<String> {
    if let Some(v) = crate::versione::ricordata(cli) {
        return v;
    }
    let d = detect_program(cli_program(cli).ok()?).await;
    if d.installed {
        crate::versione::ricorda(cli, d.version.clone());
    }
    d.version
}

/// L'accesso di una CLI dell'allowlist (#351): la CLI può rispondere adesso? Si chiama dopo
/// [`cli_detect`], solo per le CLI installate. Mai un messaggio al modello (vedi [`comando_accesso`]).
#[tauri::command]
pub async fn cli_access(app: tauri::AppHandle, cli: String, profile: Option<String>) -> Result<CliAccess, String> {
    let program = cli_program(&cli)?;
    // Un account aggiunto (#373) ha la sua cartella: l'accesso si chiede alla CLI lì dentro. Una chiave nell'ambiente di
    // chi ha lanciato l'app vale per il computer, non per un account: il verdetto di un account è quello della sua CLI.
    let con_account = profile.as_deref().is_some_and(|p| !p.is_empty());
    if !con_account && chiave_nell_ambiente(&cli, |k| std::env::var(k).ok()) {
        return Ok(CliAccess::si());
    }
    let ambiente_account = crate::profili::ambiente_per(&app, &cli, profile.as_deref()).await?;
    let Some(args) = comando_accesso(&cli) else {
        return Ok(CliAccess::no(None));
    };
    // Path risolto (Windows: lo shim `.cmd` di npm); fallback al nome nudo.
    let exe = resolve_program(program).await;
    // la chiave che Reasonance tiene per questa CLI (#200) vale anche per il controllo: così il controllo prova lei
    let (chiave_env, chiave_args) = crate::recipe::get(&cli)
        .map(crate::login::ambiente_della_chiave)
        .unwrap_or_default();
    let mut cmd = comando_tokio(&exe);
    cmd.args(args)
        .args(&chiave_args)
        .envs(chiave_env)
        .envs(ambiente_account)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // Una cartella sempre uguale: certe CLI annotano quella da cui le si lancia (Gemini CLI lo faceva).
        .current_dir(std::env::temp_dir())
        // Una CLI col login Google senza credenziali aprirebbe il browser sullo schermo della persona.
        .env("NO_BROWSER", "true")
        .kill_on_drop(true);
    let r = match tokio::time::timeout(ATTESA_ACCESSO, cmd.output()).await {
        Ok(Ok(out)) => verdetto(
            &cli,
            &Uscita {
                code: out.status.code(),
                stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
                stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
            },
        ),
        Ok(Err(e)) => CliAccess::no(Some(e.to_string())),
        Err(_) => CliAccess::no(Some("timeout".into())),
    };
    #[cfg(feature = "diagnostica")]
    eprintln!("[cli_access] {cli} → ready={} detail={:?}", r.ready, r.detail);
    Ok(r)
}

// ── I modelli di ogni CLI (#350) ──

/// Un modello che una CLI offre (#350): `id` va al flag del modello o alla richiesta `set_model`,
/// `nome` si mostra nel menu. «Automatico» (nessun flag) non è nell'elenco: lo aggiunge l'interfaccia.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct CliModel {
    pub id: String,
    pub nome: String,
    pub descrizione: Option<String>,
    /// I livelli di ragionamento che la CLI dice per questo modello (#417), nel suo ordine: vanno al segnaposto
    /// `{effort}` della ricetta. Vuoto = la CLI non ne dice, e il controllo non c'è.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub livelli: Vec<String>,
    /// Il livello che la CLI usa se non se ne passa nessuno, quando lo dice (codex `default_reasoning_level`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub livello_predefinito: Option<String>,
    /// La voce che la CLI usa con «Automatico» (claude `default`): l'interfaccia non la mostra come un modello, ne
    /// prende i livelli per Automatico.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub automatico: bool,
}

/// I livelli da un elenco JSON di stringhe o di oggetti con `effort` (codex `supported_reasoning_levels`). Solo
/// parole semplici: un livello finisce su argv.
fn livelli_da(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| a.as_slice())
        .unwrap_or_default()
        .iter()
        .filter_map(|l| l.as_str().or_else(|| l["effort"].as_str()))
        .filter(|l| livello_valido(l))
        .map(str::to_string)
        .collect()
}

/// Un livello va su argv (`--effort x`, `model_reasoning_effort=x`, `--variant x`): solo minuscole, cifre, `-` e `_`,
/// mai in testa un trattino.
pub(crate) fn livello_valido(l: &str) -> bool {
    !l.is_empty()
        && l.len() <= 32
        && !l.starts_with('-')
        && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}

const ATTESA_MODELLI: Duration = Duration::from_secs(20);

/// L'`id` della richiesta di controllo con cui si chiedono i modelli a claude.
const RICHIESTA_MODELLI: &str = "reasonance-modelli";

/// I modelli di claude dalla risposta a `initialize`, **senza messaggi al modello** (verificato su
/// 2.1.318, 04/11/2026: nessuna trascrizione lasciata). Gli alias (`opus`, `fable`, `sonnet`,
/// `haiku`) seguono il modello più nuovo di ogni famiglia e sono quelli del menu `/model`; le versioni
/// fissate (`claude-opus-4-8`…) restano fuori, come `default` (= Automatico). `None` = non è la riga
/// della risposta.
fn modelli_claude(riga: &str) -> Option<Vec<CliModel>> {
    let v: Value = serde_json::from_str(riga.trim()).ok()?;
    if v["type"] != "control_response" || v["response"]["request_id"] != RICHIESTA_MODELLI {
        return None;
    }
    let modelli = v["response"]["response"]["models"].as_array().cloned().unwrap_or_default();
    Some(
        modelli
            .iter()
            .filter_map(|m| {
                let id = m["value"].as_str()?;
                if id.starts_with("claude-") {
                    return None;
                }
                Some(CliModel {
                    id: id.to_string(),
                    nome: m["displayName"].as_str().unwrap_or(id).to_string(),
                    descrizione: m["description"].as_str().map(str::to_string),
                    // #417, claude 2.1.348: `supportsEffort` e `supportedEffortLevels` per modello
                    livelli: if m["supportsEffort"] == true { livelli_da(&m["supportedEffortLevels"]) } else { Vec::new() },
                    livello_predefinito: None,
                    automatico: id == "default",
                })
            })
            .collect(),
    )
}

/// I modelli di codex da `codex debug models` (codex-cli 0.166.0): un JSON `{"models":[…]}` con i
/// modelli dell'account; si mostrano quelli con `visibility: "list"` (gli altri sono interni: la
/// revisione automatica, gli esperimenti), nell'ordine di `priority`.
fn modelli_codex(json: &str) -> Vec<CliModel> {
    let Ok(v) = serde_json::from_str::<Value>(json.trim()) else {
        return Vec::new();
    };
    let mut modelli: Vec<(i64, CliModel)> = v["models"]
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or_default()
        .iter()
        .filter(|m| m["visibility"] == "list")
        .filter_map(|m| {
            let id = m["slug"].as_str()?;
            Some((
                m["priority"].as_i64().unwrap_or(i64::MAX),
                CliModel {
                    id: id.to_string(),
                    nome: m["display_name"].as_str().unwrap_or(id).to_string(),
                    descrizione: m["description"].as_str().map(str::to_string),
                    // #417, codex-cli 0.178.0: `supported_reasoning_levels` [{effort, description}] e `default_reasoning_level`
                    livelli: livelli_da(&m["supported_reasoning_levels"]),
                    livello_predefinito: m["default_reasoning_level"].as_str().filter(|l| livello_valido(l)).map(str::to_string),
                    automatico: false,
                },
            ))
        })
        .collect();
    modelli.sort_by_key(|(p, _)| *p);
    modelli.into_iter().map(|(_, m)| m).collect()
}

/// I modelli di opencode da `opencode models` (1.17.13): una riga per modello, `provider/modello`,
/// esattamente come li vuole `-m`.
fn modelli_opencode(testo: &str) -> Vec<CliModel> {
    testo
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && l.contains('/') && !l.contains(' '))
        .map(|l| CliModel { id: l.to_string(), nome: l.to_string(), descrizione: None, livelli: Vec::new(), livello_predefinito: None, automatico: false })
        .collect()
}

/// I modelli di opencode da `opencode models --verbose` (1.17.13, #417): per ogni modello una riga `provider/modello` e
/// poi il suo JSON, le cui `variants` sono i livelli di ragionamento (`--variant`). Una riga che non è un modello o un JSON
/// che non si legge si salta: il modello resta, senza livelli.
fn modelli_opencode_verbose(testo: &str) -> Vec<CliModel> {
    let mut out: Vec<CliModel> = Vec::new();
    let mut json = String::new();
    let chiudi = |out: &mut Vec<CliModel>, json: &mut String| {
        if let (Some(ultimo), Ok(v)) = (out.last_mut(), serde_json::from_str::<Value>(json.trim())) {
            ultimo.livelli = v["variants"]
                .as_object()
                .map(|o| o.keys().filter(|k| livello_valido(k)).cloned().collect())
                .unwrap_or_default();
        }
        json.clear();
    };
    for riga in testo.lines() {
        let r = riga.trim_end();
        let e_modello = !r.starts_with(char::is_whitespace) && r.contains('/') && !r.contains(' ') && !r.starts_with('{') && !r.starts_with('"');
        if e_modello {
            chiudi(&mut out, &mut json);
            out.push(CliModel { id: r.to_string(), nome: r.to_string(), descrizione: None, livelli: Vec::new(), livello_predefinito: None, automatico: false });
        } else if !out.is_empty() {
            json.push_str(riga);
            json.push('\n');
        }
    }
    chiudi(&mut out, &mut json);
    out
}

/// Chiede a claude i suoi modelli: si lancia senza turno, si manda `initialize` sull'ingresso, si
/// legge fino alla risposta e si chiude. `--strict-mcp-config` senza configurazione = nessun server
/// MCP acceso solo per questo.
async fn chiedi_modelli_a_claude(exe: &str, args: &[String], ambiente: &[(String, String)]) -> Result<Vec<CliModel>, String> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let mut cmd = comando_tokio(exe);
    cmd.args(args)
    .envs(ambiente.iter().map(|(k, v)| (k.as_str(), v.as_str())))
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .current_dir(std::env::temp_dir())
    .kill_on_drop(true);
    let mut figlio = cmd.spawn().map_err(|e| e.to_string())?;
    let mut ingresso = figlio.stdin.take().ok_or("niente stdin")?;
    let richiesta = serde_json::json!({
        "type": "control_request",
        "request_id": RICHIESTA_MODELLI,
        "request": { "subtype": "initialize" }
    });
    ingresso
        .write_all(format!("{richiesta}\n").as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    ingresso.flush().await.map_err(|e| e.to_string())?;
    let mut righe = BufReader::new(figlio.stdout.take().ok_or("niente stdout")?).lines();
    let esito = loop {
        match righe.next_line().await {
            Ok(Some(riga)) => {
                if let Some(m) = modelli_claude(&riga) {
                    break Ok(m);
                }
            }
            Ok(None) => break Err(parola!("rust_claude_senza_modelli")),
            Err(e) => break Err(e.to_string()),
        }
    };
    drop(ingresso);
    let _ = figlio.kill().await;
    esito
}

/// I modelli che una CLI dell'allowlist offre adesso, per il menu del modello (#350). Mai un
/// messaggio al modello. Le CLI senza un elenco nella ricetta (antigravity per ora, qwen) tornano vuote: per loro c'è
/// solo Automatico. Si chiama dopo [`cli_access`], solo per le CLI pronte.
#[tauri::command]
pub async fn cli_models(app: tauri::AppHandle, cli: String, profile: Option<String>) -> Result<Vec<CliModel>, String> {
    use crate::recipe::ModelListReader as L;
    let program = cli_program(&cli)?;
    // Senza un elenco nella ricetta (antigravity per ora, qwen): solo Automatico.
    let Some(elenco) = crate::recipe::get(&cli)?.model_list.as_ref() else {
        return Ok(Vec::new());
    };
    let exe = resolve_program(program).await;
    // i modelli dipendono dall'abbonamento: quelli di un account aggiunto (#373) si chiedono alla CLI nella sua cartella
    let ambiente = crate::profili::ambiente_per(&app, &cli, profile.as_deref()).await?;
    let lavoro = async {
        match elenco.reader {
            L::ClaudeInitialize => chiedi_modelli_a_claude(&exe, &elenco.args, &ambiente).await,
            L::CodexModelsJson | L::Lines | L::OpencodeModelsVerbose => {
                let mut cmd = comando_tokio(&exe);
                cmd.args(&elenco.args)
                    .envs(ambiente.iter().map(|(k, v)| (k.as_str(), v.as_str())))
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::null())
                    .current_dir(std::env::temp_dir())
                    .kill_on_drop(true);
                let out = cmd.output().await.map_err(|e| e.to_string())?;
                let testo = String::from_utf8_lossy(&out.stdout);
                Ok(match elenco.reader {
                    L::CodexModelsJson => modelli_codex(&testo),
                    L::OpencodeModelsVerbose => modelli_opencode_verbose(&testo),
                    _ => modelli_opencode(&testo),
                })
            }
        }
    };
    let r = match tokio::time::timeout(ATTESA_MODELLI, lavoro).await {
        Ok(r) => r,
        Err(_) => Err("timeout".to_string()),
    };
    #[cfg(feature = "diagnostica")]
    eprintln!("[cli_models] {cli} → {r:?}");
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_parse() {
        assert_eq!(
            parse_version("2.1.195 (Claude Code)").as_deref(),
            Some("2.1.195")
        );
        assert_eq!(parse_version("  3.0.0 (x)").as_deref(), Some("3.0.0"));
        // codex antepone il nome del binario (verificato dal vivo su 0.144.1).
        assert_eq!(parse_version("codex-cli 0.144.1").as_deref(), Some("0.144.1"));
        // #378: alcune CLI scrivono la «v» davanti
        assert_eq!(parse_version("opencode v1.0.3").as_deref(), Some("1.0.3"));
        assert_eq!(parse_version("V2.0").as_deref(), Some("2.0"));
        assert_eq!(parse_version("").as_deref(), None);
        assert_eq!(parse_version("solo testo").as_deref(), None);
    }

    #[test]
    fn accesso_claude_dal_lettore_json_flag() {
        let j = r#"{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max","email":"a@b.c"}"#;
        assert!(verdetto("claude", &uscita(Some(0), j, "")).ready);
        let fuori = verdetto("claude", &uscita(Some(1), r#"{"loggedIn":false}"#, ""));
        assert_eq!(fuori, CliAccess::no(Some("not logged in".into())));
        // una risposta che non è JSON non è mai un accesso; senza niente da dire resta «not logged in»
        assert!(!verdetto("claude", &uscita(Some(1), "non-json", "")).ready);
        assert_eq!(verdetto("claude", &uscita(Some(1), "", "")), CliAccess::no(Some("not logged in".into())));
    }

    fn uscita(code: Option<i32>, stdout: &str, stderr: &str) -> Uscita {
        Uscita {
            code,
            stdout: stdout.into(),
            stderr: stderr.into(),
        }
    }

    // #351 — le uscite qui sotto sono quelle VERE delle CLI, raccolte dal vivo il 03/11/2026 (i casi
    // «senza accesso» con cartelle vuote: HOME, CODEX_HOME, --config-dir).

    #[test]
    fn accesso_claude() {
        let si = r#"{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max"}"#;
        assert!(verdetto("claude", &uscita(Some(0), si, "")).ready);
        assert!(!verdetto("claude", &uscita(Some(1), r#"{"loggedIn":false}"#, "")).ready);
        assert!(!verdetto("claude", &uscita(Some(1), "", "")).ready);
    }

    #[test]
    fn accesso_codex_vale_il_codice_non_il_testo() {
        assert!(verdetto("codex", &uscita(Some(0), "", "Logged in using ChatGPT\n")).ready);
        let no = verdetto("codex", &uscita(Some(1), "", "WARNING: proceeding…\nNot logged in\n"));
        assert_eq!(no, CliAccess::no(Some("Not logged in".into())));
    }

    #[test]
    fn accesso_qoder() {
        let si = r#"{"logged_in":true,"version":"1.0.46","allow_byok":0,"username":"x"}"#;
        assert!(verdetto("qoder", &uscita(Some(0), si, "")).ready);
        // senza login esce 0 lo stesso: fa fede `logged_in`
        let no = "{\n  \"logged_in\": false,\n  \"version\": \"1.0.46\",\n  \"allow_byok\": 0\n}\n";
        assert!(!verdetto("qoder", &uscita(Some(0), no, "")).ready);
        assert!(!verdetto("qoder", &uscita(Some(1), "", "Failed to get status: boom")).ready);
    }

    #[test]
    fn accesso_opencode_coi_modelli_gratuiti() {
        // zero credenziali, ma opencode offre i suoi modelli gratuiti: risponde
        let lista = "opencode/big-pickle\nopencode/deepseek-v4-flash-free\n";
        assert!(verdetto("opencode", &uscita(Some(0), lista, "")).ready);
        assert!(!verdetto("opencode", &uscita(Some(0), "\n", "")).ready);
        assert!(!verdetto("opencode", &uscita(Some(1), "", "Error: boom")).ready);
    }

    #[test]
    fn accesso_antigravity_dal_codice_di_agy_models() {
        // con l'accesso (qui con la chiave Gemini e il finto server, agy 1.5.0): l'elenco, uscita 0
        let elenco = "gemini-4-argon-high\tGemini 4 Argon (High)\ngemini-3.8-flash-medium\tGemini 3.8 Flash\n";
        assert!(verdetto("antigravity", &uscita(Some(0), elenco, "Fetching available models...\n")).ready);
        // senza: uscita 1 e la frase di agy, che la scheda mostra così com'è
        let senza = "Fetching available models...\nError: Please sign in to view available models. Launch the CLI without arguments to sign in.\n";
        assert_eq!(
            verdetto("antigravity", &uscita(Some(1), "", senza)),
            CliAccess::no(Some(
                "Error: Please sign in to view available models. Launch the CLI without arguments to sign in.".into()
            ))
        );
    }

    #[test]
    fn accesso_qwen_dal_suo_result() {
        let niente = r#"{"type":"result","subtype":"error_during_execution","is_error":true,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0},"error":{"message":"No auth type is selected. Please configure an auth type (e.g. via settings or `--auth-type`) before running in non-interactive mode."}}"#;
        let no = verdetto("qwen", &uscita(Some(1), niente, ""));
        assert!(!no.ready);
        assert!(no.detail.unwrap().starts_with("No auth type is selected"));
        // la stessa risposta con l'uscita 0 (HOME vuota): conta il `result`, non il codice
        assert!(!verdetto("qwen", &uscita(Some(0), niente, "")).ready);
        let chiuso = r#"{"type":"result","is_error":true,"error":{"message":"Qwen OAuth free tier was discontinued on 2026-04-15. Run /auth to switch…"}}"#;
        assert!(!verdetto("qwen", &uscita(Some(1), chiuso, "")).ready);
        // con l'accesso: esce pulita senza dire niente
        assert!(verdetto("qwen", &uscita(Some(0), "", "")).ready);
        assert!(!verdetto("qwen", &uscita(Some(1), "", "boom")).ready);
    }

    #[test]
    fn chiavi_nell_ambiente() {
        let env = |k: &str| (k == "CODEX_API_KEY").then(|| "sk-x".to_string());
        assert!(chiave_nell_ambiente("codex", env));
        assert!(!chiave_nell_ambiente("qoder", env));
        assert!(!chiave_nell_ambiente("codex", |_| Some("  ".into())), "vuota non vale");
        let pat = |k: &str| (k == "QODER_PERSONAL_ACCESS_TOKEN").then(|| "pat".to_string());
        assert!(chiave_nell_ambiente("qoder", pat));
        assert!(!chiave_nell_ambiente("antigravity", |_| Some("x".into())));
    }

    #[test]
    fn ogni_cli_dell_allowlist_ha_il_suo_controllo() {
        for cli in ["claude", "antigravity", "qwen", "codex", "opencode", "qoder"] {
            assert!(cli_program(cli).is_ok());
            assert!(comando_accesso(cli).is_some(), "{cli} senza controllo dell'accesso");
        }
    }

    /// #243: il caso che rompeva Windows. `where gemini` con la CLI installata da npm elenca
    /// DUE file, con lo script POSIX (senza estensione) per PRIMO. Prendendo la prima riga si
    /// finiva su un file che Windows non sa eseguire → «non installata» → assente dal menu.
    #[test]
    fn windows_scarta_lo_script_npm_senza_estensione() {
        let where_out = "C:\\Users\\g\\AppData\\Roaming\\npm\\gemini\r\n\
                         C:\\Users\\g\\AppData\\Roaming\\npm\\gemini.cmd\r\n";
        assert_eq!(
            scegli_eseguibile(where_out, true).as_deref(),
            Some("C:\\Users\\g\\AppData\\Roaming\\npm\\gemini.cmd"),
            "su Windows va scelto lo shim .cmd, non lo script POSIX che apre la lista"
        );
    }

    #[test]
    fn windows_preferisce_exe_a_cmd() {
        let where_out = "C:\\npm\\claude.cmd\nC:\\Programs\\claude.exe\n";
        assert_eq!(
            scegli_eseguibile(where_out, true).as_deref(),
            Some("C:\\Programs\\claude.exe"),
            "l'eseguibile nativo batte lo shim, ovunque compaia nella lista"
        );
    }

    #[test]
    fn windows_senza_estensioni_note_ripiega_sulla_prima() {
        // Comportamento storico preservato: meglio un tentativo che nessun path.
        assert_eq!(
            scegli_eseguibile("C:\\strano\\codex\n", true).as_deref(),
            Some("C:\\strano\\codex")
        );
        assert_eq!(scegli_eseguibile("", true), None);
        assert_eq!(scegli_eseguibile("   \n\n", true), None);
    }

    #[test]
    fn unix_prende_la_prima_riga() {
        // `which` ne stampa una sola: su Unix nulla cambia rispetto a prima.
        assert_eq!(
            scegli_eseguibile("/usr/local/bin/gemini\n", false).as_deref(),
            Some("/usr/local/bin/gemini")
        );
        // Un file senza estensione su Unix è NORMALE: non va scartato.
        assert_eq!(
            scegli_eseguibile("/home/u/.npm/bin/codex\n/usr/bin/codex\n", false).as_deref(),
            Some("/home/u/.npm/bin/codex")
        );
        assert_eq!(scegli_eseguibile("", false), None);
    }

    #[test]
    fn cli_program_allowlist_chiusa() {
        assert_eq!(cli_program("claude").unwrap(), "claude");
        assert_eq!(cli_program("antigravity").unwrap(), "agy", "chiave antigravity → binario agy");
        assert!(cli_program("gemini").is_err(), "Gemini CLI non c'è più (#359)");
        assert_eq!(cli_program("qwen").unwrap(), "qwen");
        assert_eq!(cli_program("qoder").unwrap(), "qodercli", "chiave qoder → binario qodercli");
        assert!(cli_program("rm").is_err(), "mai binari arbitrari dal webview");
        assert!(cli_program("").is_err());
    }

    // ── #417: i livelli di ragionamento, dalle uscite VERE delle CLI (16/12/2026) ──
    #[test]
    fn livelli_di_claude_dalla_risposta_a_initialize() {
        // claude 2.1.348: la voce `default` (= Automatico) porta i suoi livelli; Haiku 4.5 senza `supportsEffort` non ne ha
        let riga = r#"{"type":"control_response","response":{"subtype":"success","request_id":"reasonance-modelli","response":{"models":[
            {"value":"default","resolvedModel":"claude-opus-5-5","displayName":"Default (recommended)","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"]},
            {"value":"sonnet","displayName":"Sonnet 5.5","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"]},
            {"value":"haiku","displayName":"Haiku 4.5","supportsThinkingOff":true}]}}}"#;
        let m = modelli_claude(&riga.replace('\n', "")).expect("è la risposta");
        assert_eq!(m.len(), 3);
        assert!(m[0].automatico && m[0].id == "default");
        assert_eq!(m[0].livelli, ["low", "medium", "high", "xhigh", "max"]);
        assert!(!m[1].automatico);
        assert_eq!(m[1].livelli.len(), 5);
        assert!(m[2].livelli.is_empty(), "senza supportsEffort niente livelli");
    }

    #[test]
    fn livelli_di_codex_e_il_suo_predefinito() {
        // codex-cli 0.178.0, `codex debug models` (accorciato)
        let json = r#"{"models":[{"slug":"gpt-6.3-astra","display_name":"GPT-6.3 Astra","visibility":"list","priority":1,
            "default_reasoning_level":"low","supported_reasoning_levels":[{"effort":"low","description":"Fast"},{"effort":"high","description":"Deep"},{"effort":"$(rm -rf)","description":"x"}]}]}"#;
        let m = modelli_codex(json);
        assert_eq!(m[0].livelli, ["low", "high"], "un livello che non è una parola semplice non passa");
        assert_eq!(m[0].livello_predefinito.as_deref(), Some("low"));
    }

    #[test]
    fn livelli_di_opencode_dalle_varianti() {
        // opencode 1.17.13, `opencode models --verbose` (accorciato): riga del modello, poi il suo JSON
        let testo = "opencode/big-pickle\n{\n  \"id\": \"big-pickle\",\n  \"variants\": {}\n}\nopencode/muse-ember-1.1-free\n{\n  \"id\": \"muse\",\n  \"variants\": {\n    \"low\": {},\n    \"max\": {\"x\": 1}\n  }\n}\n";
        let m = modelli_opencode_verbose(testo);
        assert_eq!(m.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["opencode/big-pickle", "opencode/muse-ember-1.1-free"]);
        assert!(m[0].livelli.is_empty());
        assert_eq!(m[1].livelli, ["low", "max"]);
    }

    #[test]
    fn un_livello_e_una_parola_semplice() {
        for ok in ["low", "xhigh", "max", "very-high", "level_2"] {
            assert!(livello_valido(ok), "{ok}");
        }
        for no in ["", "-x", "--effort", "High", "a b", "x;y", "a\"b", &"a".repeat(33)] {
            assert!(!livello_valido(no), "{no:?}");
        }
    }

    // ── #350: i modelli, dalle uscite VERE delle CLI (04/11/2026) ──

    #[test]
    fn modelli_claude_dalla_risposta_a_initialize() {
        // Riga vera di claude 2.1.318, accorciata ai campi che servono.
        let riga = r#"{"type":"control_response","response":{"subtype":"success","request_id":"reasonance-modelli","response":{"commands":[],"models":[
            {"value":"default","resolvedModel":"claude-opus-5-5","displayName":"Default (recommended)","description":"Opus 5.5 · Best for everyday, complex tasks"},
            {"value":"opus","resolvedModel":"claude-opus-5-5","displayName":"Opus 5.5","description":"For complex work and everyday tasks"},
            {"value":"fable","resolvedModel":"claude-fable-5-1","displayName":"Fable 5.1","description":"For your toughest challenges"},
            {"value":"sonnet","resolvedModel":"claude-sonnet-5-5","displayName":"Sonnet 5.5","description":"Most efficient for simpler tasks"},
            {"value":"haiku","resolvedModel":"claude-haiku-5-5","displayName":"Haiku 5.5","description":"Fastest for quick answers"},
            {"value":"claude-opus-4-8","resolvedModel":"claude-opus-4-8","displayName":"Opus 4.8","description":"Best for everyday, complex tasks"}
        ]}}}"#;
        let m = modelli_claude(&riga.replace('\n', "")).expect("è la risposta");
        let ids: Vec<&str> = m.iter().map(|x| x.id.as_str()).collect();
        // `default` resta, segnata come la voce di Automatico (#417: ne servono i livelli); le versioni fissate no
        assert_eq!(ids, ["default", "opus", "fable", "sonnet", "haiku"], "alias sì, versioni fissate no");
        assert!(m[0].automatico && !m[1].automatico);
        assert_eq!(m[2].nome, "Fable 5.1");
        assert_eq!(m[2].descrizione.as_deref(), Some("For your toughest challenges"));
        // le altre righe (gli hook all'avvio, una risposta a un'altra richiesta) non sono la risposta
        assert!(modelli_claude(r#"{"type":"system","subtype":"hook_started"}"#).is_none());
        assert!(modelli_claude(r#"{"type":"control_response","response":{"request_id":"m1"}}"#).is_none());
        assert!(modelli_claude("non è json").is_none());
    }

    #[test]
    fn modelli_codex_solo_quelli_da_mostrare_nell_ordine_giusto() {
        // Forma vera di `codex debug models` (codex-cli 0.166.0), coi campi che servono.
        let json = r#"{"models":[
            {"slug":"gpt-6-astra","display_name":"GPT-6-Astra","description":"Frontier intelligence","visibility":"list","priority":3},
            {"slug":"gpt-6.1-sol","display_name":"GPT-6.1-Sol","description":"Latest workhorse","visibility":"list","priority":0},
            {"slug":"codex-auto-review","display_name":"Codex Auto Review","visibility":"hide","priority":43},
            {"slug":"gpt-6.1-terra","display_name":"GPT-6.1 Terra","visibility":"list","priority":1}
        ]}"#;
        let m = modelli_codex(json);
        let ids: Vec<&str> = m.iter().map(|x| x.id.as_str()).collect();
        assert_eq!(ids, ["gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-astra"]);
        assert_eq!(m[0].nome, "GPT-6.1-Sol");
        assert!(modelli_codex("Error: not logged in").is_empty());
    }

    #[test]
    fn modelli_opencode_una_riga_per_modello() {
        let testo = "opencode/beam-free\nopencode/big-pickle\n\nanthropic/claude-sonnet-5-5\nUn avviso qualunque\n";
        let ids: Vec<String> = modelli_opencode(testo).into_iter().map(|m| m.id).collect();
        assert_eq!(ids, ["opencode/beam-free", "opencode/big-pickle", "anthropic/claude-sonnet-5-5"]);
    }
}
