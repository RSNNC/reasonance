//! Server **MCP** minimale che porta i browser tool alle CLI (#249, fetta 3a).
//!
//! ## Perché a mano, e non l'SDK
//! Il protocollo che ci serve è piccolo — `initialize`, `tools/list`, `tools/call`, `ping`, in
//! JSON-RPC 2.0 su un solo endpoint — e lo appoggiamo su `hyper`, che già gira per l'anteprima.
//! Niente dipendenza pesante (rmcp/axum), niente crate rilasciato ieri, controllo totale
//! sull'output. Scelta dell'utente: «la migliore per tecnologia, col minore degli sbattimenti».
//!
//! ## Un cuore, due prese
//! Non è un secondo motore: espone gli **stessi** tool del canale API, eseguiti dallo **stesso**
//! `pilot_bridge` (registro + esecutore verso l'iframe). Qui c'è solo il protocollo davanti. Il
//! canale API resta in-process (nessun hop); le CLI arrivano via questo HTTP di loopback.
//!
//! ## Trasporto
//! HTTP Streamable su **127.0.0.1** (non `localhost`: evitiamo l'ambiguità IPv4/IPv6 che ci ha già
//! morso in #244 — annunciamo l'IPv4 esplicito). Solo `POST /mcp`. Nessuno stream server→client
//! (`GET` = 405): le nostre risposte sono tutte richiesta→risposta. Bind su loopback + controllo
//! dell'header `Host` = niente DNS-rebinding.
//!
//! Il giro completo (CLI → HTTP → app → iframe → ritorno) è verificabile solo con le CLI reali e
//! l'app viva: **headed/collaudo**. Qui è unit-testato il layer protocollo (routing, framing,
//! errori), che è dove i bug di forma si nascondono.

use std::convert::Infallible;
use std::sync::OnceLock;

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde_json::{json, Value};
use tokio::net::TcpListener;

/// La versione di protocollo MCP che dichiariamo (stabile a luglio 2026).
const PROTOCOL: &str = "2025-11-25";

/// Porta del server, nota dopo `start` → serve alla config MCP passata alle CLI (fetta 3b).
static PORT: OnceLock<u16> = OnceLock::new();

/// URL da mettere nella config MCP delle CLI (la usa `mcp_inject`, fetta 3b). `None` se il server
/// non è ancora partito.
pub fn url() -> Option<String> {
    PORT.get().map(|p| format!("http://127.0.0.1:{p}/mcp"))
}

/// Avvia il server su una porta effimera di loopback e ritorna la porta. Il task vive quanto l'app.
pub async fn start() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let _ = PORT.set(port);

    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                break;
            };
            tokio::spawn(async move {
                let io = TokioIo::new(stream);
                let _ = http1::Builder::new()
                    .serve_connection(io, service_fn(handle))
                    .await;
            });
        }
    });
    Ok(port)
}

/// Il server degli strumenti dell'anteprima è acceso? L'interfaccia, se non lo è, lo dice nel pannello Anteprima invece
/// di lasciar credere che le CLI li abbiano (#262). Il server parte all'avvio dell'app, in parallelo: si aspetta fino a
/// tre secondi che abbia la sua porta prima di rispondere di no.
#[tauri::command]
pub async fn strumenti_anteprima_attivi() -> bool {
    for _ in 0..30 {
        if url().is_some() {
            return true;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    false
}

fn testo(status: StatusCode, body: &str) -> Response<Full<Bytes>> {
    Response::builder()
        .status(status)
        .body(Full::new(Bytes::from(body.to_owned())))
        .unwrap()
}

fn json_resp(v: &Value) -> Response<Full<Bytes>> {
    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", "application/json")
        .body(Full::new(Bytes::from(v.to_string())))
        .unwrap()
}

/// L'header `Host` è un loopback? (guardia DNS-rebinding, cheap.)
fn host_e_loopback(req: &Request<Incoming>) -> bool {
    let Some(h) = req.headers().get(hyper::header::HOST).and_then(|v| v.to_str().ok()) else {
        return true; // niente Host (HTTP/1.0): il bind è già solo su 127.0.0.1
    };
    let host = h.split(':').next().unwrap_or("");
    matches!(host, "127.0.0.1" | "localhost" | "[::1]" | "::1")
}

async fn handle(req: Request<Incoming>) -> Result<Response<Full<Bytes>>, Infallible> {
    if !host_e_loopback(&req) {
        return Ok(testo(StatusCode::FORBIDDEN, "host non consentito"));
    }
    if req.method() != hyper::Method::POST {
        // Niente stream server→client: non offriamo GET/SSE.
        return Ok(testo(StatusCode::METHOD_NOT_ALLOWED, "usa POST /mcp"));
    }

    let bytes = match req.into_body().collect().await {
        Ok(b) => b.to_bytes(),
        Err(_) => return Ok(json_resp(&errore(Value::Null, -32700, "unreadable request body"))),
    };
    let msg: Value = match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(_) => return Ok(json_resp(&errore(Value::Null, -32700, "invalid JSON"))),
    };

    match rpc(&msg).await {
        // richiesta con id → risposta JSON-RPC
        Some(resp) => Ok(json_resp(&resp)),
        // notifica (senza id, es. `notifications/initialized`) → nessun corpo
        None => Ok(testo(StatusCode::ACCEPTED, "")),
    }
}

fn errore(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// I tool nel formato MCP (`inputSchema` in camelCase). Solo i browser tool: le CLI hanno già i
/// loro tool su file/shell — noi aggiungiamo SOLO ciò che a loro manca.
fn tools_list() -> Vec<Value> {
    crate::pilot_bridge::specs()
        .into_iter()
        .map(|s| json!({ "name": s.name, "description": s.description, "inputSchema": s.input_schema }))
        .collect()
}

/// Gestisce un messaggio JSON-RPC. `None` = era una notifica (nessuna risposta).
async fn rpc(msg: &Value) -> Option<Value> {
    // Le notifiche non hanno `id`: si accettano e basta (es. `notifications/initialized`).
    let id = msg.get("id").cloned()?;
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");

    let esito: Result<Value, (i64, String)> = match method {
        "initialize" => Ok(json!({
            "protocolVersion": PROTOCOL,
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "reasonance-browser", "version": env!("CARGO_PKG_VERSION") },
            // il server dice da sé che cosa sono i suoi strumenti e quando servono (#261): lo leggono claude, codex,
            // opencode e qwen; il testo lo scrive `istruzioni.rs`
            "instructions": crate::istruzioni::del_server_mcp()
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools_list() })),
        "tools/call" => {
            let params = msg.get("params");
            let name = params.and_then(|p| p.get("name")).and_then(Value::as_str).unwrap_or("");
            let args = params
                .and_then(|p| p.get("arguments"))
                .cloned()
                .unwrap_or_else(|| json!({}));
            if !crate::pilot_bridge::is_pilot_tool(name) {
                Err((-32602, format!("tool not exposed: {name}")))
            } else {
                // Stesso esecutore del canale API. L'esito (anche l'errore, es. anteprima chiusa)
                // torna come CallToolResult con `isError`: il modello lo LEGGE, non è un crash.
                let r = crate::pilot_bridge::dispatch(name, &args).await;
                let mut content = vec![json!({ "type": "text", "text": r.output })];
                // `vedi`: lo screenshot come `ImageContent` MCP (il modello lo VEDE). ⚠️ Claude Code
                // lo rende COLLASSATO di default (issue #238) — da verificare al collaudo.
                if let Some(img) = r.image {
                    content.push(json!({ "type": "image", "data": img, "mimeType": "image/png" }));
                }
                Ok(json!({ "content": content, "isError": r.is_error }))
            }
        }
        other => Err((-32601, format!("unsupported method: {other}"))),
    };

    Some(match esito {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => errore(id, code, &message),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn initialize_dichiara_protocollo_e_capacita_tool() {
        let r = rpc(&json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }))
            .await
            .unwrap();
        assert_eq!(r["result"]["protocolVersion"], PROTOCOL);
        assert!(r["result"]["capabilities"]["tools"].is_object());
        assert_eq!(r["result"]["serverInfo"]["name"], "reasonance-browser");
        // #261: le istruzioni del server viaggiano con gli strumenti
        let istruzioni = r["result"]["instructions"].as_str().expect("instructions nella risposta a initialize");
        assert!(istruzioni.contains("browser_snapshot") && istruzioni.contains("Reasonance"));
        assert_eq!(r["id"], 1);
    }

    #[tokio::test]
    async fn tools_list_espone_i_browser_tool_in_formato_mcp() {
        let r = rpc(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }))
            .await
            .unwrap();
        let tools = r["result"]["tools"].as_array().unwrap();
        assert!(!tools.is_empty());
        // formato MCP: camelCase `inputSchema`, e ci sono i nostri tool.
        assert!(tools.iter().all(|t| t.get("inputSchema").is_some()));
        let nomi: Vec<&str> = tools.iter().filter_map(|t| t["name"].as_str()).collect();
        assert!(nomi.contains(&"browser_snapshot"));
        assert!(nomi.contains(&"browser_click"));
    }

    #[tokio::test]
    async fn tools_call_su_tool_non_esposto_e_errore_di_parametri() {
        let r = rpc(&json!({
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": { "name": "read_file", "arguments": {} }
        }))
        .await
        .unwrap();
        assert_eq!(r["error"]["code"], -32602);
    }

    #[tokio::test]
    async fn tools_call_di_un_browser_tool_torna_un_callresult_ben_formato() {
        // Senza app/anteprima, `dispatch` fallisce con grazia → CallToolResult con isError:true.
        // Ciò che conta qui è il FRAMING (content[].text + isError), non l'esito.
        let r = rpc(&json!({
            "jsonrpc": "2.0", "id": 4, "method": "tools/call",
            "params": { "name": "browser_snapshot", "arguments": {} }
        }))
        .await
        .unwrap();
        assert!(r["result"]["content"][0]["text"].is_string());
        assert_eq!(r["result"]["isError"], true);
    }

    #[tokio::test]
    async fn metodo_ignoto_e_errore_jsonrpc() {
        let r = rpc(&json!({ "jsonrpc": "2.0", "id": 5, "method": "pippo" }))
            .await
            .unwrap();
        assert_eq!(r["error"]["code"], -32601);
    }

    #[tokio::test]
    async fn una_notifica_senza_id_non_produce_risposta() {
        assert!(rpc(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
            .await
            .is_none());
    }

    /// Giro HTTP VERO su socket di loopback: verifica il trasporto (hyper, framing JSON sul filo,
    /// 405 su GET, `url()`), non solo `rpc()`. Non serve display né CLI → gira anche qui.
    #[tokio::test]
    async fn giro_http_reale_initialize_tools_list_e_405() {
        start().await.unwrap();
        let base = url().expect("porta nota dopo start");
        assert!(base.starts_with("http://127.0.0.1:")); // IPv4 esplicito (niente ambiguità #244)
        let client = reqwest::Client::new();

        let init: Value = client
            .post(&base)
            .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(init["result"]["protocolVersion"], PROTOCOL);

        let list: Value = client
            .post(&base)
            .json(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let nomi: Vec<String> = list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["name"].as_str().map(str::to_string))
            .collect();
        assert!(nomi.iter().any(|n| n == "browser_snapshot"));

        // Non offriamo stream server→client: GET dev'essere rifiutato.
        let get = client.get(&base).send().await.unwrap();
        assert_eq!(get.status().as_u16(), 405);
    }
}
