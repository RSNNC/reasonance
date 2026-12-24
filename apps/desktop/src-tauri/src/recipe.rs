//! Le ricette BUILT-IN delle CLI (#296, fase F1): la fonte unica di ciò che l'host sa di ciascuna CLI.
//!
//! Gli STESSI sei JSON di `src/lib/transport/recipes/` sono inclusi qui a compile-time: un solo posto in cui una CLI
//! esiste, due consumatori (l'interfaccia di là, l'host di qua). La forma è il contratto degli add-on
//! (`@reasonance/addon-contract`, transport-spec.ts); la validità delle sei la prova `tests/ricette.test.ts`, e
//! l'equivalenza col codice di prima la provano gli ORACOLI nei test di `agent.rs` (gli argomenti di lancio, byte per
//! byte) e di `claude.rs` (i verdetti dell'accesso e gli elenchi dei modelli, sulle uscite vere delle CLI). Con la F2
//! questo modulo diventa il registro che carica anche le ricette che arrivano da fuori, validate.
//!
//! Il registro È l'allowlist: dal webview arriva una chiave (`cliId`), mai il nome di un binario. Una ricetta sceglie,
//! non definisce: i lettori dell'accesso e dei modelli, i modi di consegna e d'iniezione sono codice dell'host,
//! chiamato per nome.

use serde::Deserialize;
use std::collections::HashMap;
use std::sync::LazyLock;

/// Come si consegna il turno (speculare a `TurnDelivery` del contratto).
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub(crate) enum TurnDelivery {
    /// Processo che resta vivo, turni NDJSON su stdin (claude, e qwen e qoder che ne parlano lo stream-json).
    #[serde(rename = "stdin-stream-json")]
    StdinStreamJson,
    /// Un processo per turno, UNA riga evento `{"event":"user",…}` su stdin e poi EOF (antigravity).
    #[serde(rename = "stdin-event-json-once")]
    StdinEventJsonOnce,
    /// Un processo per turno, testo su stdin fino a EOF (codex con `exec`, opencode).
    #[serde(rename = "stdin-plain-once")]
    StdinPlainOnce,
    /// Un processo per turno, il messaggio negli argomenti (nessuna ricetta di serie dal 22/12/2026: opencode lo legge dallo
    /// stdin, #421).
    #[serde(rename = "argv-once")]
    ArgvOnce,
}

/// Metodo d'iniezione MCP (speculare a `McpInjectMethod`; `mcp_inject.rs` li implementa).
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub(crate) enum McpInject {
    #[serde(rename = "argv-mcp-config")]
    ArgvMcpConfig,
    #[serde(rename = "argv-dot-notation")]
    ArgvDotNotation,
    #[serde(rename = "env-opencode")]
    EnvOpencode,
    /// `--mcp-config` con lo schema di qwen (`httpUrl`) e la scoperta che aspetta (#262).
    #[serde(rename = "argv-qwen-mcp-config")]
    ArgvQwenMcpConfig,
    /// `mcp_config.json` nella nostra cartella-plugin di Antigravity (#262).
    #[serde(rename = "project-agents-plugin")]
    ProjectAgentsPlugin,
    #[serde(rename = "none")]
    None,
}

/// La porta da cui passano le istruzioni di Reasonance (#261; speculare a `SystemInstructionsMethod` del contratto).
/// Il testo lo scrive `istruzioni.rs`; la ricetta dice solo da dove entra.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub(crate) enum SystemInstructions {
    /// `--append-system-prompt <testo>` (claude, qwen, qoder).
    #[serde(rename = "argv-append-system-prompt")]
    ArgvAppendSystemPrompt,
    /// `-c developer_instructions="<testo>"` (codex).
    #[serde(rename = "argv-developer-instructions")]
    ArgvDeveloperInstructions,
    /// Un file nella cartella di Reasonance, elencato in `instructions` di `OPENCODE_CONFIG_CONTENT` (opencode).
    #[serde(rename = "env-opencode-instructions")]
    EnvOpencodeInstructions,
    /// Una cartella-plugin nostra, `<progetto>/.agents/plugins/reasonance/` (antigravity).
    #[serde(rename = "project-agents-plugin")]
    ProjectAgentsPlugin,
    #[serde(rename = "none")]
    None,
}

/// Come viaggiano le immagini (#58): nel messaggio, `-i <file>` negli argomenti (codex), `@./relativo` DENTRO il
/// prompt (antigravity, il cui flusso in ingresso porta solo testo), o non viaggiano.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub(crate) enum ImageDelivery {
    #[serde(rename = "inline")]
    Inline,
    #[serde(rename = "temp-file-argv")]
    TempFileArgv,
    #[serde(rename = "temp-file-prompt")]
    TempFilePrompt,
    #[serde(rename = "none")]
    None,
}

#[derive(Debug, Deserialize)]
pub(crate) struct Media {
    pub images: ImageDelivery,
}

/// Una voce del modello di lancio: argomento letterale, o gruppo condizionale, emesso solo se il segnaposto `when` ha
/// un valore presente e non in `skip_if` (la regola «default = Automatico = nessun flag»).
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub(crate) enum LaunchArg {
    Lit(String),
    Group {
        when: String,
        #[serde(rename = "skipIf", default)]
        skip_if: Vec<String>,
        args: Vec<String>,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Launch {
    pub new_session: Vec<LaunchArg>,
    pub resume: Vec<LaunchArg>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Constraints {
    /// Claude rifiuta `--dangerously-skip-permissions` come root: la guardia sta nell'host.
    #[serde(default)]
    pub root_with_skip_permissions: Option<String>,
}

/// Come l'host legge la risposta del controllo dell'accesso (#351): i lettori sono in `claude.rs`, `verdetto`.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub(crate) enum AccessReader {
    #[serde(rename = "json-flag")]
    JsonFlag,
    #[serde(rename = "exit-code")]
    ExitCode,
    #[serde(rename = "lists-lines")]
    ListsLines,
    #[serde(rename = "stream-json-result")]
    StreamJsonResult,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Access {
    pub args: Vec<String>,
    pub reader: AccessReader,
    /// `json-flag`: il campo booleano.
    #[serde(default)]
    pub field: Option<String>,
    /// `exit-code`: i codici che vogliono dire «pronta» (senza: 0).
    #[serde(default)]
    pub ready_codes: Option<Vec<i32>>,
    /// Le variabili d'ambiente che valgono come accesso anche se il controllo non le guarda.
    #[serde(default)]
    pub env_keys: Vec<String>,
}

/// Come l'host legge l'elenco dei modelli della CLI (#350): i lettori sono in `claude.rs`, `cli_models`.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub(crate) enum ModelListReader {
    #[serde(rename = "claude-initialize")]
    ClaudeInitialize,
    #[serde(rename = "codex-models-json")]
    CodexModelsJson,
    #[serde(rename = "lines")]
    Lines,
    /// opencode `models --verbose`: i modelli con le loro `variants`, i livelli di ragionamento (#417).
    #[serde(rename = "opencode-models-verbose")]
    OpencodeModelsVerbose,
}

#[derive(Debug, Deserialize)]
pub(crate) struct ModelList {
    pub args: Vec<String>,
    pub reader: ModelListReader,
}

/// Come funziona un modo d'accesso (#200; speculare a `LoginKind` del contratto 0.5.0).
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub(crate) enum LoginKind {
    #[serde(rename = "link-code")]
    LinkCode,
    #[serde(rename = "link-wait")]
    LinkWait,
    #[serde(rename = "api-key")]
    ApiKey,
    #[serde(rename = "terminal")]
    Terminal,
}

/// Una scelta fissa che accompagna una chiave (l'indirizzo e il modello di un fornitore).
#[derive(Debug, Deserialize)]
pub(crate) struct KeyChoice {
    pub id: String,
    pub env: std::collections::BTreeMap<String, String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LoginKey {
    /// `stdin`: data una volta al comando della CLI, che la conserva; `env`: la tiene l'host, passata al lancio.
    pub via: String,
    #[serde(default)]
    pub env: Option<String>,
    #[serde(default)]
    pub choices: Vec<KeyChoice>,
    #[serde(default)]
    pub launch_args: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LoginMethod {
    pub id: String,
    pub kind: LoginKind,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub code_prompt: Option<String>,
    #[serde(default)]
    pub key: Option<LoginKey>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct Login {
    pub methods: Vec<LoginMethod>,
}

/// Come si sceglie la cartella di configurazione di una CLI, cioè dove tiene il suo accesso (#373, contratto 0.8.0): la
/// variabile d'ambiente che la indica. Chi la dichiara può avere più account della stessa AI, uno per cartella (`profili.rs`).
/// Solo ciò che si è verificato sulla CLI vera: `CLAUDE_CONFIG_DIR`, `CODEX_HOME`.
#[derive(Debug, Deserialize)]
pub(crate) struct Profiles {
    pub env: String,
}

/// Come l'host legge chi è l'account, dalla risposta della CLI (`profili.rs`, `account_da_uscita`).
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub(crate) enum AccountReader {
    /// stdout è un JSON e i campi si leggono per percorso (claude `auth status --json`).
    #[serde(rename = "json-fields")]
    JsonFields,
}

#[derive(Debug, Default, Deserialize)]
pub(crate) struct AccountFields {
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub plan: Option<String>,
    #[serde(default)]
    pub organization: Option<String>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct AccountProbe {
    pub args: Vec<String>,
    pub reader: AccountReader,
    #[serde(default)]
    pub fields: AccountFields,
}

/// Il protocollo di un processo che resta acceso per tutta la chat (#421; speculare a `SessionServerProtocol` del contratto
/// 0.10.0). Il nucleo lo parla in `codex_app_server.rs`.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
pub(crate) enum SessionServerProtocol {
    /// `codex app-server`: JSON-RPC sullo stdio, `initialize` → `thread/start|resume` → un `turn/start` per messaggio.
    #[serde(rename = "codex-app-server")]
    CodexAppServer,
}

/// Che cosa fa la CLI con un messaggio scritto mentre lavora (#396, contratto 0.11.0; speculare a `MidTurnMode`). Lo legge la pagina;
/// qui serve a tenere il lato Rust d'accordo con la ricetta (la prova `solo_claude_e_codex_leggono_a_meta_turno`).
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq)]
pub(crate) enum MidTurn {
    /// Lo legge alla richiesta al modello dopo il passo in corso, nello stesso turno (Claude Code).
    #[serde(rename = "next-step")]
    NextStep,
    /// Entra subito nel turno in corso (Codex, `turn/steer`, col processo della chat).
    #[serde(rename = "immediate")]
    Immediate,
    /// Un messaggio per volta: la chat lo tiene finché il turno non finisce.
    #[default]
    #[serde(rename = "after-turn")]
    AfterTurn,
}

/// La modalità autonoma («yolo») con cui il nucleo apre il thread: la stessa di `--dangerously-bypass-approvals-and-sandbox`.
/// Il contratto ammette solo questi valori (nessuna approvazione, nessuna sandbox): la ricetta la dichiara, la prova
/// `ogni_ricetta_parte_autonoma` la controlla.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Autonomia {
    pub approval_policy: String,
    pub sandbox: String,
}

/// Un processo per chat, acceso per tutta la chat (#421, contratto 0.10.0): come si accende, da quale versione c'è, e in
/// che modalità si apre il thread. Se non parte, non risponde o la CLI è più vecchia di `min_version`, il nucleo usa
/// `launch` come prima (il ripiego) e lo scrive nel registro.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SessionServer {
    pub protocol: SessionServerProtocol,
    pub args: Vec<String>,
    pub min_version: String,
    pub autonomy: Autonomia,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Recipe {
    pub cli_id: String,
    /// Il nome per la persona («opencode», «Codex»): serve alla frase della versione minima (#378).
    pub display_name: String,
    pub binary: String,
    /// La versione più vecchia con cui la ricetta funziona (#378, `versione.rs`).
    #[serde(default)]
    pub min_version: Option<String>,
    pub turn_delivery: TurnDelivery,
    pub mcp_inject: McpInject,
    pub system_instructions: SystemInstructions,
    pub media: Media,
    pub launch: Launch,
    #[serde(default)]
    pub constraints: Constraints,
    #[serde(default)]
    pub access: Option<Access>,
    #[serde(default)]
    pub model_list: Option<ModelList>,
    #[serde(default)]
    pub login: Option<Login>,
    /// Come si sceglie la cartella di configurazione (#373): senza, niente account aggiunti.
    #[serde(default)]
    pub profiles: Option<Profiles>,
    /// Come la CLI dice chi è l'account (#373): senza, l'interfaccia dà un nome di serie.
    #[serde(default)]
    pub account: Option<AccountProbe>,
    /// Un processo per chat invece di uno per turno (#421): senza, ogni turno lancia `launch`.
    #[serde(default)]
    pub session_server: Option<SessionServer>,
    /// Che cosa fa la CLI con un messaggio scritto mentre lavora (#396): senza, uno per volta.
    #[serde(default)]
    #[allow(dead_code)] // lo legge la pagina (`midTurn` nella ricetta); da questo lato lo guarda solo la prova «solo_claude_e_codex_leggono_a_meta_turno»
    pub mid_turn: MidTurn,
}

impl Recipe {
    pub(crate) fn refuses_root(&self) -> bool {
        self.constraints.root_with_skip_permissions.as_deref() == Some("refuse")
    }

    /// Un modo d'accesso della ricetta, per id. Sconosciuto = errore: il webview non sceglie comandi.
    pub(crate) fn login_method(&self, id: &str) -> Result<&LoginMethod, String> {
        self.login
            .as_ref()
            .and_then(|l| l.methods.iter().find(|m| m.id == id))
            .ok_or_else(|| format!("modo d'accesso sconosciuto per {}: {id}", self.cli_id))
    }

    /// Il modo d'accesso con la chiave tenuta dall'host, se la ricetta ne ha uno.
    pub(crate) fn env_key_method(&self) -> Option<&LoginMethod> {
        self.login.as_ref()?.methods.iter().find(|m| {
            m.kind == LoginKind::ApiKey && m.key.as_ref().is_some_and(|k| k.via == "env")
        })
    }
}

/// I valori che l'HOST possiede al lancio: l'unica sorgente delle sostituzioni. Il set dei segnaposto è chiuso dal
/// contratto: un modello di lancio non è un linguaggio di formattazione.
pub(crate) struct LaunchValues<'a> {
    pub session_id: &'a str,
    pub model: Option<&'a str>,
    /// Il livello di ragionamento della chat (#417), uno di quelli che la CLI ha detto; `None` o vuoto = Automatico.
    pub effort: Option<&'a str>,
    pub prompt: Option<&'a str>,
}

impl LaunchValues<'_> {
    fn get(&self, name: &str) -> Option<&str> {
        match name {
            "sessionId" => Some(self.session_id),
            "model" => self.model,
            "effort" => self.effort,
            "prompt" => self.prompt,
            _ => None,
        }
    }

    fn substitute(&self, s: &str) -> String {
        let mut out = s.to_string();
        for token in ["sessionId", "model", "effort", "prompt"] {
            let needle = format!("{{{token}}}");
            if out.contains(&needle) {
                out = out.replace(&needle, self.get(token).unwrap_or(""));
            }
        }
        out
    }
}

/// Gli argomenti di lancio di una sessione nuova o ripresa, dal modello della ricetta. Al posto dei sei `build_*_args`
/// di prima, che restano come ORACOLI nei test di `agent.rs` a provare l'equivalenza byte per byte. Gli argomenti
/// MCP e il `-i` delle immagini si aggiungono DOPO, in `agent_start`, nello stesso ordine di prima.
pub(crate) fn build_launch_args(r: &Recipe, resume: bool, v: &LaunchValues<'_>) -> Vec<String> {
    let template = if resume { &r.launch.resume } else { &r.launch.new_session };
    let mut out: Vec<String> = Vec::new();
    for entry in template {
        match entry {
            LaunchArg::Lit(s) => out.push(v.substitute(s)),
            LaunchArg::Group {
                when,
                skip_if,
                args,
            } => {
                let presente = match v.get(when) {
                    None => false,
                    Some(val) => !skip_if.iter().any(|s| s == val),
                };
                if presente {
                    out.extend(args.iter().map(|a| v.substitute(a)));
                }
            }
        }
    }
    out
}

/// I sei JSON, identici a quelli che importa l'interfaccia: la fonte è UNA.
static RAW: [&str; 6] = [
    include_str!("../../src/lib/transport/recipes/claude.json"),
    include_str!("../../src/lib/transport/recipes/antigravity.json"),
    include_str!("../../src/lib/transport/recipes/qwen.json"),
    include_str!("../../src/lib/transport/recipes/codex.json"),
    include_str!("../../src/lib/transport/recipes/opencode.json"),
    include_str!("../../src/lib/transport/recipes/qoder.json"),
];

static REGISTRY: LazyLock<HashMap<String, Recipe>> = LazyLock::new(|| {
    RAW.iter()
        .map(|s| {
            let r: Recipe = serde_json::from_str(s).expect("ricetta built-in non leggibile");
            (r.cli_id.clone(), r)
        })
        .collect()
});

/// Allowlist CHIUSA: una chiave sconosciuta è un errore, mai un default (il «default storico = claude» è morto con
/// #299/#300).
pub(crate) fn get(cli: &str) -> Result<&'static Recipe, String> {
    REGISTRY
        .get(cli)
        .ok_or_else(|| format!("CLI non supportata: {cli}"))
}

/// Il binario di una CLI, per il riconoscimento e il lancio.
pub(crate) fn binary_of(cli: &str) -> Result<&'static str, String> {
    get(cli).map(|r| r.binary.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Tutte le CLI partono in modalità autonoma, ognuna col suo flag, sia nella sessione nuova sia alla ripresa: il
    /// proprietario, 08/11/2026, «tutte le interfacce devono sempre aprirsi in yolo mode … serve per permettere anche di
    /// installare dipendenze senza l'intervento dell'utente». Una ricetta nuova senza il suo flag fa fallire questa prova.
    #[test]
    fn ogni_ricetta_parte_autonoma() {
        let flag = |cli: &str| match cli {
            "claude" | "qoder" | "antigravity" => "--dangerously-skip-permissions",
            "qwen" => "--yolo",
            "codex" => "--dangerously-bypass-approvals-and-sandbox",
            "opencode" => "--auto",
            altra => panic!("CLI senza il suo flag di autonomia in questa prova: {altra}"),
        };
        let v = LaunchValues { session_id: "sid-1", model: None, effort: None, prompt: Some("ciao") };
        assert_eq!(REGISTRY.len(), 6);
        for (cli, r) in REGISTRY.iter() {
            for resume in [false, true] {
                let a = build_launch_args(r, resume, &v);
                assert!(a.iter().any(|x| x == flag(cli)), "{cli} resume={resume} non parte autonoma: {a:?}");
            }
            // #421: anche il processo per chat parte autonomo, nel thread nuovo e alla ripresa: niente approvazioni, niente
            // sandbox (i parametri veri di `thread/start` e `thread/resume`, costruiti dal nucleo)
            if let Some(srv) = &r.session_server {
                let o = crate::codex_app_server::OpzioniThread {
                    cwd: Some("/progetto"),
                    istruzioni: "x",
                    mcp_url: None,
                    autonomia: &srv.autonomy,
                };
                for riprendi in [None, Some("t-1")] {
                    let p = crate::codex_app_server::parametri_thread(riprendi, &o);
                    assert_eq!(p["approvalPolicy"], "never", "{cli}: {p}");
                    assert_eq!(p["sandbox"], "danger-full-access", "{cli}: {p}");
                }
            }
        }
    }

    /// #396: solo Claude e Codex leggono un messaggio scritto mentre lavorano; le altre ne prendono uno per volta. «next-step» vuole lo stdin
    /// vivo con le righe di controllo, «immediate» il processo che resta (il contratto 0.11.0 lo controlla anche in TypeScript).
    #[test]
    fn solo_claude_e_codex_leggono_a_meta_turno() {
        let mut diverse: Vec<_> = REGISTRY.iter().filter(|(_, r)| r.mid_turn != MidTurn::AfterTurn).map(|(c, r)| (c.as_str(), r.mid_turn)).collect();
        diverse.sort_by_key(|(c, _)| *c);
        assert_eq!(diverse, [("claude", MidTurn::NextStep), ("codex", MidTurn::Immediate)]);
        assert!(get("codex").unwrap().session_server.is_some(), "«immediate» vuole il processo che resta");
        assert_eq!(get("claude").unwrap().turn_delivery, TurnDelivery::StdinStreamJson, "«next-step» vuole lo stdin vivo");
    }

    /// #421: solo Codex ha il processo per chat, e la versione da cui c'è non è più vecchia di quella della ricetta.
    #[test]
    fn solo_codex_ha_il_processo_per_chat() {
        let con: Vec<_> = REGISTRY.iter().filter(|(_, r)| r.session_server.is_some()).map(|(c, _)| c.as_str()).collect();
        assert_eq!(con, ["codex"]);
        let r = get("codex").unwrap();
        let srv = r.session_server.as_ref().unwrap();
        assert_eq!(srv.protocol, SessionServerProtocol::CodexAppServer);
        assert_eq!(srv.args, ["app-server"]);
        assert!(!crate::versione::troppo_vecchia(&srv.min_version, r.min_version.as_deref().unwrap()));
    }

    /// #417: il livello arriva come lo vuole ogni CLI (claude `--effort`, codex il valore TOML di `-c`, opencode
    /// `--variant` prima del messaggio), nella sessione nuova e alla ripresa; Automatico e le CLI senza livelli: niente.
    #[test]
    fn il_livello_di_ragionamento_arriva_a_ogni_cli_che_lo_conosce() {
        let con = LaunchValues { session_id: "sid-1", model: Some("default"), effort: Some("high"), prompt: Some("ciao") };
        let auto = LaunchValues { effort: Some("default"), ..LaunchValues { session_id: "sid-1", model: None, effort: None, prompt: Some("ciao") } };
        for resume in [false, true] {
            let a = build_launch_args(get("claude").unwrap(), resume, &con);
            let i = a.iter().position(|x| x == "--effort").expect("claude --effort");
            assert_eq!(a[i + 1], "high");
            let a = build_launch_args(get("codex").unwrap(), resume, &con);
            let i = a.iter().position(|x| x == "model_reasoning_effort=\"high\"").expect("codex -c");
            assert_eq!(a[i - 1], "-c");
            let a = build_launch_args(get("opencode").unwrap(), resume, &con);
            let i = a.iter().position(|x| x == "--variant").expect("opencode --variant");
            assert_eq!(a[i + 1], "high");
            // il messaggio va sullo stdin (#421): mai negli argomenti
            assert!(!a.iter().any(|x| x == "ciao"), "{a:?}");
            for cli in ["claude", "codex", "opencode", "qwen", "qoder", "antigravity"] {
                let a = build_launch_args(get(cli).unwrap(), resume, &auto);
                assert!(!a.iter().any(|x| x == "--effort" || x == "--variant" || x.contains("reasoning")), "{cli} Automatico: {a:?}");
            }
            for cli in ["qwen", "qoder", "antigravity"] {
                let a = build_launch_args(get(cli).unwrap(), resume, &con);
                assert!(!a.iter().any(|x| x.contains("high")), "{cli} non ha livelli: {a:?}");
            }
        }
    }

    /// La domanda dell'agente (#356, il proprietario 03/11/2026: «perché il modello dovrebbe prendere una decisione da
    /// solo?»). Claude parte senza lo strumento delle domande con le scelte, sia nella sessione nuova sia alla ripresa;
    /// il flag prende più valori, quindi dopo `AskUserQuestion` ne viene un altro (non il messaggio né un valore del
    /// modello); e i permessi restano quelli di prima: `--disallowedTools` toglie uno strumento, non apre né chiude
    /// niente. Le altre CLI non hanno un flag documentato e verificabile col loro `--help` in questo contenitore: Codex
    /// offre `request_user_input` e risponde «unavailable in Default mode» (verificato su 0.173.0, nessun flag lo toglie),
    /// le altre quattro non sono installate. Una ricetta che aggiunge `--disallowedTools` senza averlo provato fallisce qui.
    #[test]
    fn claude_parte_senza_lo_strumento_delle_domande_e_i_permessi_non_cambiano() {
        let v = LaunchValues { session_id: "sid-1", model: Some("opus"), effort: None, prompt: Some("ciao") };
        let claude = get("claude").unwrap();
        for resume in [false, true] {
            let a = build_launch_args(claude, resume, &v);
            let i = a.iter().position(|x| x == "--disallowedTools").expect("il flag c'è");
            assert_eq!(a[i + 1], "AskUserQuestion", "resume={resume}");
            assert!(a[i + 2].starts_with("--"), "dopo il valore un altro flag, o l'opzione ne prenderebbe un secondo: {a:?}");
            assert_eq!(a.iter().filter(|x| *x == "--disallowedTools").count(), 1);
            // i permessi: la modalità autonoma c'è, e niente che li tocchi
            assert!(a.iter().any(|x| x == "--dangerously-skip-permissions"));
            for tocca_i_permessi in ["--permission-prompts", "--permission-mode", "--allowedTools", "--permission-prompt-tool"] {
                assert!(!a.iter().any(|x| x == tocca_i_permessi), "{tocca_i_permessi} cambierebbe i permessi: {a:?}");
            }
        }
        for (cli, r) in REGISTRY.iter() {
            if cli == "claude" {
                continue;
            }
            for resume in [false, true] {
                let a = build_launch_args(r, resume, &v);
                assert!(
                    !a.iter().any(|x| x.eq_ignore_ascii_case("--disallowedTools")),
                    "{cli}: un flag non provato sulla CLI vera"
                );
            }
        }
    }

    #[test]
    fn le_sei_ricette_si_leggono_e_il_registro_e_chiuso() {
        for cli in ["claude", "antigravity", "qwen", "codex", "opencode", "qoder"] {
            assert_eq!(get(cli).unwrap().cli_id, cli);
        }
        assert!(get("gemini").is_err(), "Gemini CLI non c'è più (#359): le chat vecchie non la lanciano");
        assert!(get("rm").is_err(), "mai un binario arbitrario dal webview");
        assert!(get("").is_err());
        assert_eq!(binary_of("qoder").unwrap(), "qodercli");
    }

    /// Gli account della stessa AI (#373): solo le CLI di cui si è verificata la variabile d'ambiente con la CLI vera
    /// (Claude 2.1.335, Codex 0.173.0, il 03/12/2026). Le altre quattro non sono installate in questo contenitore: per
    /// loro nessuna dichiarazione, e l'interfaccia non offre «Aggiungi un account». Una dichiarazione nuova si fa dopo
    /// aver provato la CLI vera con due cartelle (`profili::tests::dal_vivo_…`).
    #[test]
    fn solo_claude_e_codex_dichiarano_la_cartella_dell_account() {
        let con: Vec<_> = {
            let mut v: Vec<_> = REGISTRY.iter().filter(|(_, r)| r.profiles.is_some()).map(|(c, _)| c.as_str()).collect();
            v.sort();
            v
        };
        assert_eq!(con, ["claude", "codex"]);
        assert_eq!(get("claude").unwrap().profiles.as_ref().unwrap().env, "CLAUDE_CONFIG_DIR");
        assert_eq!(get("codex").unwrap().profiles.as_ref().unwrap().env, "CODEX_HOME");
        // chi dice chi è l'account: Claude (`auth status --json`); Codex no, e non si leggono i suoi file
        assert!(get("claude").unwrap().account.is_some());
        assert!(REGISTRY.iter().all(|(c, r)| c == "claude" || r.account.is_none()));
    }

    #[test]
    fn i_gruppi_condizionali_saltano_automatico() {
        let r = get("antigravity").unwrap();
        let senza = LaunchValues { session_id: "s", model: Some("default"), effort: None, prompt: None };
        assert!(!build_launch_args(r, false, &senza).iter().any(|a| a == "--model"));
        let con = LaunchValues { model: Some("gemini-3.1-pro-high"), ..senza };
        let a = build_launch_args(r, false, &con);
        assert!(a.windows(2).any(|w| w[0] == "--model" && w[1] == "gemini-3.1-pro-high"));
    }
}
