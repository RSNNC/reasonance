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
use http_body_util::combinators::UnsyncBoxBody;
use http_body_util::{BodyExt, Full, StreamBody};
use hyper::body::Frame;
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

/// Il corpo di una risposta: tutto in una volta, o uno stream (`ask_secret`, che aspetta la persona).
type Corpo = UnsyncBoxBody<Bytes, Infallible>;

fn intero(b: String) -> Corpo {
    Full::new(Bytes::from(b)).boxed_unsync()
}

fn testo(status: StatusCode, body: &str) -> Response<Corpo> {
    Response::builder()
        .status(status)
        .body(intero(body.to_owned()))
        .unwrap()
}

fn json_resp(v: &Value) -> Response<Corpo> {
    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", "application/json")
        .body(intero(v.to_string()))
        .unwrap()
}

/// Ogni quanto lo stream di `ask_secret` dà un segno di vita. Senza, opencode 1.19.6 chiude a 300 s senza risposta
/// («The operation timed out», provato il 26/12/2026) qualunque sia il suo `timeout`.
const SEGNO_DI_VITA: std::time::Duration = std::time::Duration::from_secs(20);

/// Una riga dello stream SSE con un messaggio JSON-RPC.
fn evento(v: &Value) -> Result<Frame<Bytes>, Infallible> {
    Ok(Frame::data(Bytes::from(format!("event: message\ndata: {v}\n\n"))))
}

/// `ask_secret` (#398) risponde con uno stream SSE (HTTP Streamable lo ammette per una richiesta): le intestazioni partono
/// subito, ogni 20 s un avanzamento (se la CLI ha dato un `progressToken`) o un commento, poi la risposta. Se la CLI se ne va
/// lo stream si chiude, l'attesa cade e la carta si chiude (`chiavi::ChiudiSeAperta`).
fn risposta_che_aspetta(id: Value, codice: String, args: Value, gettone: Option<Value>) -> Response<Corpo> {
    let (tx, rx) = tokio::sync::mpsc::channel::<Result<Frame<Bytes>, Infallible>>(4);
    tokio::spawn(async move {
        let attesa = crate::chiavi::chiedi(&codice, &args);
        tokio::pin!(attesa);
        let mut battito = tokio::time::interval_at(tokio::time::Instant::now() + SEGNO_DI_VITA, SEGNO_DI_VITA);
        let mut n = 0u64;
        loop {
            tokio::select! {
                (testo, errore) = &mut attesa => {
                    let r = json!({ "jsonrpc": "2.0", "id": id, "result": {
                        "content": [{ "type": "text", "text": testo }], "isError": errore
                    } });
                    let _ = tx.send(evento(&r)).await;
                    break;
                }
                _ = battito.tick() => {
                    n += 1;
                    let segno = match &gettone {
                        Some(t) => evento(&json!({ "jsonrpc": "2.0", "method": "notifications/progress", "params": {
                            "progressToken": t, "progress": n, "message": "Waiting for the person to type the secret"
                        } })),
                        None => Ok(Frame::data(Bytes::from_static(b": waiting\n\n"))),
                    };
                    if tx.send(segno).await.is_err() {
                        break; // la CLI se n'è andata: l'attesa cade qui
                    }
                }
            }
        }
    });
    let corpo = StreamBody::new(futures_util::stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|f| (f, rx))
    }));
    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", "text/event-stream")
        .header("cache-control", "no-cache")
        .body(BodyExt::boxed_unsync(corpo))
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

async fn handle(req: Request<Incoming>) -> Result<Response<Corpo>, Infallible> {
    if !host_e_loopback(&req) {
        return Ok(testo(StatusCode::FORBIDDEN, "host non consentito"));
    }
    if req.method() != hyper::Method::POST {
        // Niente stream server→client: non offriamo GET/SSE.
        return Ok(testo(StatusCode::METHOD_NOT_ALLOWED, "usa POST /mcp"));
    }

    // `/mcp/c/<codice>`: l'indirizzo di una chat con la sua cartella, che ha anche lo strumento delle chiavi (#398)
    let chat = crate::chiavi::chat_del_percorso(req.uri().path());
    let sa_lo_stream = req
        .headers()
        .get(hyper::header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|a| a.contains("text/event-stream"));
    let bytes = match req.into_body().collect().await {
        Ok(b) => b.to_bytes(),
        Err(_) => return Ok(json_resp(&errore(Value::Null, -32700, "unreadable request body"))),
    };
    let msg: Value = match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(_) => return Ok(json_resp(&errore(Value::Null, -32700, "invalid JSON"))),
    };

    if let (Some(codice), true) = (chat.as_ref(), sa_lo_stream) {
        let p = msg.get("params");
        if msg.get("method").and_then(Value::as_str) == Some("tools/call")
            && p.and_then(|p| p.get("name")).and_then(Value::as_str) == Some(crate::chiavi::STRUMENTO)
        {
            if let Some(id) = msg.get("id").cloned() {
                let args = p.and_then(|p| p.get("arguments")).cloned().unwrap_or_else(|| json!({}));
                let gettone = p.and_then(|p| p.get("_meta")).and_then(|m| m.get("progressToken")).cloned();
                return Ok(risposta_che_aspetta(id, codice.clone(), args, gettone));
            }
        }
    }

    match rpc(&msg, chat.as_deref()).await {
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
fn tools_list(chat: Option<&str>) -> Vec<Value> {
    let mut t: Vec<Value> = crate::pilot_bridge::specs()
        .into_iter()
        .map(|s| json!({ "name": s.name, "description": s.description, "inputSchema": s.input_schema }))
        .collect();
    // le chiavi (#398) solo a una chat con la sua cartella: senza non c'è un `.env` dove metterle
    if chat.is_some() {
        t.push(crate::chiavi::specifica());
    }
    t
}

/// Gestisce un messaggio JSON-RPC. `None` = era una notifica (nessuna risposta).
async fn rpc(msg: &Value, chat: Option<&str>) -> Option<Value> {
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
        "tools/list" => Ok(json!({ "tools": tools_list(chat) })),
        "tools/call" => {
            let params = msg.get("params");
            let name = params.and_then(|p| p.get("name")).and_then(Value::as_str).unwrap_or("");
            let args = params
                .and_then(|p| p.get("arguments"))
                .cloned()
                .unwrap_or_else(|| json!({}));
            if let (crate::chiavi::STRUMENTO, Some(codice)) = (name, chat) {
                // aspetta la persona (#398): il valore non torna mai, solo la frase per il modello
                let (testo, errore) = crate::chiavi::chiedi(codice, &args).await;
                Ok(json!({ "content": [{ "type": "text", "text": testo }], "isError": errore }))
            } else if !crate::pilot_bridge::is_pilot_tool(name) {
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
        let r = rpc(&json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }), None).await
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
        let r = rpc(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }), None).await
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
        }), None).await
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
        }), None).await
        .unwrap();
        assert!(r["result"]["content"][0]["text"].is_string());
        assert_eq!(r["result"]["isError"], true);
    }

    #[tokio::test]
    async fn lo_strumento_delle_chiavi_c_e_solo_all_indirizzo_di_una_chat() {
        // #398: all'indirizzo semplice non c'è, né in elenco né da chiamare
        let lista = |r: Value| -> Vec<String> {
            r["result"]["tools"].as_array().unwrap().iter().filter_map(|t| t["name"].as_str().map(String::from)).collect()
        };
        let senza = rpc(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }), None).await.unwrap();
        assert!(!lista(senza).contains(&"ask_secret".to_string()));
        let r = rpc(&json!({
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": { "name": "ask_secret", "arguments": { "name": "K", "purpose": "x" } }
        }), None).await
        .unwrap();
        assert_eq!(r["error"]["code"], -32602);
        // all'indirizzo di una chat c'è, e un nome sbagliato torna come esito da leggere, non come crash
        let url = crate::chiavi::url_della_chat("http://127.0.0.1:1/mcp", "chat-mcp", "/tmp");
        let codice = crate::chiavi::chat_del_percorso(url.strip_prefix("http://127.0.0.1:1").unwrap()).unwrap();
        let con = rpc(&json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list" }), Some(&codice)).await.unwrap();
        assert!(lista(con).contains(&"ask_secret".to_string()));
        let r = rpc(&json!({
            "jsonrpc": "2.0", "id": 4, "method": "tools/call",
            "params": { "name": "ask_secret", "arguments": { "name": "1 no", "purpose": "x" } }
        }), Some(&codice)).await
        .unwrap();
        assert_eq!(r["result"]["isError"], true);
    }

    #[tokio::test]
    async fn metodo_ignoto_e_errore_jsonrpc() {
        let r = rpc(&json!({ "jsonrpc": "2.0", "id": 5, "method": "pippo" }), None).await
            .unwrap();
        assert_eq!(r["error"]["code"], -32601);
    }

    #[tokio::test]
    async fn una_notifica_senza_id_non_produce_risposta() {
        assert!(rpc(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }), None).await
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
