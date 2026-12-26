//! Iniezione della config del nostro server MCP nelle CLI, **al lancio** (#249, fetta 3b).
//!
//! Nessuna attivazione manuale dell'utente, e nessun file della SUA config toccato: passiamo tutto
//! per argomento o variabile d'ambiente, per-invocazione, e sparisce alla chiusura del processo. È
//! Reasonance che lancia la CLI → è Reasonance che le dice dove trovare i browser tool.
//!
//! - **Claude / Codex** → argomento (`--mcp-config` / `-c`), pulito.
//! - **opencode** → variabile d'ambiente `OPENCODE_CONFIG_CONTENT` (config inline, dove viaggiano anche le
//!   istruzioni di Reasonance, #261).
//! - **Qwen** (#262) → `--mcp-config` con lo schema SUO (`httpUrl`; Qwen Code è un fork di Gemini CLI, non di claude),
//!   più `QWEN_CODE_LEGACY_MCP_BLOCKING=1`: senza, qwen cerca gli strumenti in sottofondo e la prima richiesta parte
//!   senza (visto su 0.19.9 col finto server, 06/11/2026). L'opzione è nel codice di qwen dalla 0.15.5, non nella doc.
//! - **Antigravity** (#262) → non ha un aggancio per una sola sessione: il server va in `mcp_config.json` (`serverUrl`)
//!   della nostra cartella-plugin, che vive quanto il turno (`istruzioni::PluginAntigravity`). agy lo elenca sotto
//!   `call_mcp_tool` e lo usa senza chiedere il permesso (`--dangerously-skip-permissions`), provato su 1.5.1 e su 1.5.23
//!   (03/12/2026, #262): dalla 1.5.18 elenca gli strumenti come «Lazy» nel blocco `<mcp_servers>` del prompt e dichiara
//!   `call_mcp_tool` fra gli strumenti della richiesta, non più nel testo: un controllo che cerchi il nome nel testo dice
//!   «manca» quando c'è (`e2e-tauri/strumenti-offerti.mjs`).
//!
//! ⚠️ Gli SCHEMI qui sono quelli documentati a luglio 2026, ma «si connette DAVVERO» lo dice solo il
//! collaudo con le CLI reali. Qui è testata la **costruzione** degli argomenti/variabili, non la
//! connessione — che in questo ambiente non è verificabile.

use serde_json::json;

/// Nome con cui il nostro server compare tra i tool della CLI.
const NOME: &str = "reasonance-browser";

/// Quanto una CLI aspetta uno strumento di Reasonance (#398): la chiave la scrive una persona, che può metterci minuti.
/// Il server risponde da sé prima (`chiavi::ATTESA`, 25 minuti), con uno stream che dà un segno di vita ogni 20 s
/// (`mcp_server::risposta_che_aspetta`). Provato il 26/12/2026 con 400 s. Con una risposta muta Claude Code 2.1.358 smette a
/// 60 s («The operation timed out») e a 300 s di silenzio (`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`), opencode 1.19.6 a 60 s
/// («MCP error -32001») e, col suo `timeout` alzato, a 300 s; Codex aspettava già. Con lo stream aspettano tutti e tre 400 s
/// (Claude anche senza queste variabili, che restano per sicurezza).
pub const ATTESA_MS: u64 = 30 * 60 * 1000;

/// Claude Code (e Qoder, che ne è un parente): i due limiti dell'attesa degli strumenti MCP, per variabile d'ambiente.
pub fn claude_mcp_env() -> Vec<(String, String)> {
    vec![
        ("MCP_TOOL_TIMEOUT".into(), ATTESA_MS.to_string()),
        ("CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT".into(), ATTESA_MS.to_string()),
    ]
}

/// Claude Code: `--mcp-config <json>` (inline). `--strict-mcp-config` è già negli argomenti base →
/// la CLI usa SOLO il nostro server, non eredita la config MCP dell'utente (isolamento di #201).
pub fn claude_mcp_args(url: &str) -> Vec<String> {
    let cfg = json!({ "mcpServers": { NOME: { "type": "http", "url": url } } });
    vec!["--mcp-config".into(), cfg.to_string()]
}

/// Codex: override `-c` in dot-notation (non persiste su `config.toml`). Chiave con underscore (la
/// dot-notation non ama i trattini). Transport HTTP (Codex lo supporta, doc ufficiale).
pub fn codex_mcp_args(url: &str) -> Vec<String> {
    vec![
        "-c".into(),
        format!("mcp_servers.reasonance_browser.url=\"{url}\""),
        "-c".into(),
        format!("mcp_servers.reasonance_browser.tool_timeout_sec={}", ATTESA_MS / 1000),
    ]
}

/// Qwen: `--mcp-config <json>` con lo schema di qwen (`httpUrl` = HTTP in streaming; `url` sarebbe SSE).
pub fn qwen_mcp_args(url: &str) -> Vec<String> {
    // `timeout` in millisecondi per server (lo schema di Gemini CLI, di cui qwen è un fork); non provato: qwen qui non ha un accesso
    let cfg = json!({ "mcpServers": { NOME: { "httpUrl": url, "timeout": ATTESA_MS } } });
    vec!["--mcp-config".into(), cfg.to_string()]
}

/// Qwen: la variabile che fa aspettare la scoperta degli strumenti MCP prima della prima richiesta.
pub fn qwen_mcp_env() -> (String, String) {
    ("QWEN_CODE_LEGACY_MCP_BLOCKING".into(), "1".into())
}

/// Antigravity: il contenuto di `mcp_config.json` della cartella-plugin (`serverUrl`; `httpUrl` agy non lo accetta).
pub fn antigravity_mcp_config(url: &str) -> String {
    json!({ "mcpServers": { NOME: { "serverUrl": url } } }).to_string()
}

/// opencode: la voce `mcp` della config inline (`OPENCODE_CONFIG_CONTENT`), non persistente, che non tocca quella
/// dell'utente. Server remoto (HTTP) abilitato. Nella stessa config viaggiano anche le istruzioni (#261): la compone
/// `agent_start` con `opencode_config_env`.
pub fn opencode_mcp(url: &str) -> serde_json::Value {
    json!({ NOME: { "type": "remote", "url": url, "enabled": true, "timeout": ATTESA_MS } })
}

/// La variabile della config inline di opencode, dalle voci raccolte (`mcp`, `instructions`). `None` se non c'è
/// niente da dire: opencode parte con la config della persona e basta.
pub fn opencode_config_env(voci: serde_json::Map<String, serde_json::Value>) -> Option<(String, String)> {
    if voci.is_empty() {
        return None;
    }
    Some(("OPENCODE_CONFIG_CONTENT".into(), serde_json::Value::Object(voci).to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    const URL: &str = "http://127.0.0.1:54321/mcp";

    #[test]
    fn claude_passa_un_mcp_config_json_valido_con_l_url() {
        let a = claude_mcp_args(URL);
        assert_eq!(a[0], "--mcp-config");
        let v: Value = serde_json::from_str(&a[1]).expect("il config dev'essere JSON valido");
        assert_eq!(v["mcpServers"][NOME]["url"], URL);
        assert_eq!(v["mcpServers"][NOME]["type"], "http");
    }

    #[test]
    fn codex_usa_c_dot_notation_con_l_url() {
        let a = codex_mcp_args(URL);
        assert_eq!(a[0], "-c");
        assert_eq!(a[1], format!("mcp_servers.reasonance_browser.url=\"{URL}\""));
        assert_eq!(a[2], "-c");
        assert_eq!(a[3], "mcp_servers.reasonance_browser.tool_timeout_sec=1800");
    }

    #[test]
    fn opencode_mette_un_config_inline_nell_ambiente() {
        let mut voci = serde_json::Map::new();
        voci.insert("mcp".into(), opencode_mcp(URL));
        let (k, v) = opencode_config_env(voci).unwrap();
        assert_eq!(k, "OPENCODE_CONFIG_CONTENT");
        let cfg: Value = serde_json::from_str(&v).expect("config inline JSON valido");
        assert_eq!(cfg["mcp"][NOME]["url"], URL);
        assert_eq!(cfg["mcp"][NOME]["type"], "remote");
        assert_eq!(cfg["mcp"][NOME]["enabled"], true);
        assert_eq!(cfg["mcp"][NOME]["timeout"], ATTESA_MS);
    }

    #[test]
    fn qwen_ha_il_suo_schema_e_aspetta_gli_strumenti() {
        let a = qwen_mcp_args(URL);
        assert_eq!(a[0], "--mcp-config");
        let v: Value = serde_json::from_str(&a[1]).unwrap();
        assert_eq!(v["mcpServers"][NOME]["httpUrl"], URL);
        assert!(v["mcpServers"][NOME].get("type").is_none(), "lo schema di claude qwen non lo legge");
        assert_eq!(qwen_mcp_env(), ("QWEN_CODE_LEGACY_MCP_BLOCKING".to_string(), "1".to_string()));
    }

    #[test]
    fn claude_aspetta_gli_strumenti_mezz_ora() {
        let e = claude_mcp_env();
        assert!(e.contains(&("MCP_TOOL_TIMEOUT".to_string(), "1800000".to_string())));
        assert!(e.contains(&("CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT".to_string(), "1800000".to_string())));
    }

    #[test]
    fn antigravity_vuole_server_url() {
        let v: Value = serde_json::from_str(&antigravity_mcp_config(URL)).unwrap();
        assert_eq!(v["mcpServers"][NOME]["serverUrl"], URL);
    }

    #[test]
    fn opencode_senza_niente_da_dire_non_riceve_la_variabile() {
        assert!(opencode_config_env(serde_json::Map::new()).is_none());
    }

    #[test]
    fn l_url_finisce_correttamente_escapato_ovunque() {
        // Un url con caratteri da escapare non deve rompere il JSON (serde se ne occupa).
        let a = claude_mcp_args("http://127.0.0.1:1/a\"b");
        assert!(serde_json::from_str::<Value>(&a[1]).is_ok());
    }
}
