//! Server dell'**Anteprima**. Due modi, una sola porta di loopback:
//!
//!  - [`Origin::Folder`] → serve la cartella del progetto (sito statico costruito dall'agente);
//!  - [`Origin::Upstream`] → **reverse-proxy** verso un dev-server (`vite`/`next`) o un sito in cloud;
//!  - [`Origin::Punto`] → serve **com'era** la cartella in un punto di ripristino (#387, «Guarda com'era»), in sola
//!    lettura: un elenco chiuso di file (percorso nel sito → file dell'archivio), mai il disco della persona.
//!
//! In entrambi i casi **iniettiamo il bridge dell'anteprima nell'HTML che serviamo**. È il punto
//! chiave: il bridge non va più infilato *dall'esterno* nella pagina (cosa che richiedeva la webview
//! nativa, rotta su Linux — Tauri #10420/#13071), perché **la pagina la serviamo noi** e ce lo
//! mettiamo dentro mentre passa. Così l'anteprima torna a essere un banale `<iframe>`, posizionato
//! dal CSS, identico su tutti i sistemi.
//!
//! Ne discende anche la sicurezza: l'iframe punta SEMPRE a questo server (loopback), mai al sito
//! remoto → è **cross-origin** rispetto all'app, quindi la pagina NON può raggiungere l'IPC di
//! Tauri. Il bridge risponde via `postMessage`, che cross-origin funziona. (La vecchia capability
//! `remote` + il comando `preview_event` non servono più.)
//!
//! **HMR / WebSocket**: quando l'upstream risponde `101 Switching Protocols` non parliamo il
//! protocollo WebSocket — ci limitiamo a **rilanciare i byte nei due sensi**
//! (`copy_bidirectional`). Relay trasparente: l'hot-reload di vite continua a funzionare senza che
//! noi si debba parsare un solo frame.
//!
//! Crate autonomo, SENZA Tauri: la logica HTTP/sicurezza resta testabile in CI headless, senza
//! GTK/WebKit. Il wrapper `#[tauri::command]` vive in `src-tauri/src/local_server.rs`.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinHandle;

type Body = Full<Bytes>;

/// Cosa serviamo.
#[derive(Clone, Debug)]
pub enum Origin {
    /// Una cartella su disco (il progetto costruito dall'agente).
    Folder(PathBuf),
    /// Un server già in ascolto (dev-server dell'utente, o un sito in cloud): gli facciamo da proxy.
    Upstream(String),
    /// Com'era la cartella in un punto di ripristino (#387): percorso nel sito (con `/`) → file che ne tiene il
    /// contenuto. In sola lettura e a elenco chiuso: ciò che non è nell'elenco non si serve, qualunque sia l'indirizzo.
    Punto(BTreeMap<String, PathBuf>),
}

struct Ctx {
    origin: Origin,
    /// Sorgente del bridge, iniettato in ogni HTML servito.
    bridge: String,
    client: reqwest::Client,
    /// Upstream con la famiglia loopback già disambiguata (`127.0.0.1` o `[::1]`).
    ///
    /// **Cache, non verdetto** (#244): si popola alla prima richiesta e si **svuota** appena una
    /// connessione viene rifiutata, così la famiglia viene ri-sondata invece di restare sbagliata
    /// per tutta la vita del proxy. Vuota = ancora da sondare.
    upstream_risolto: tokio::sync::RwLock<Option<String>>,
}

impl Ctx {
    /// L'upstream da contattare adesso: usa la famiglia già sondata, o la sonda ora.
    ///
    /// Il risultato si memorizza **solo se il sondaggio ha davvero fissato una famiglia**: se il
    /// dev-server non è ancora in ascolto, `disambigua_loopback` restituisce l'URL con `localhost`
    /// invariato — memorizzarlo vorrebbe dire condannare il proxy a un host ambiguo per sempre,
    /// che è esattamente il bug #244.
    async fn upstream(&self, base: &str) -> String {
        if let Some(u) = self.upstream_risolto.read().await.clone() {
            return u;
        }
        let risolto = match reqwest::Url::parse(base) {
            Ok(url) => disambigua_loopback(url).await,
            Err(_) => base.to_string(),
        };
        let risolto = risolto.trim_end_matches('/').to_string();
        if !e_localhost(&risolto) {
            *self.upstream_risolto.write().await = Some(risolto.clone());
        }
        risolto
    }

    /// Butta via la famiglia sondata: la prossima richiesta ri-sonda da zero.
    async fn scorda_upstream(&self) {
        *self.upstream_risolto.write().await = None;
    }
}

/// L'host è ancora l'ambiguo `localhost` (cioè: la disambiguazione non ha concluso)?
fn e_localhost(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|u| u.host_str() == Some("localhost"))
}

/// Server dell'anteprima in ascolto su loopback. `Drop` lo ferma e libera la porta.
#[derive(Debug)]
pub struct PreviewServer {
    port: u16,
    handle: Option<JoinHandle<()>>,
}

impl PreviewServer {
    /// Avvia il server su una porta effimera di loopback. `bridge` è il sorgente JS da iniettare
    /// nell'HTML (stringa vuota = nessuna iniezione).
    pub async fn start(origin: Origin, bridge: String) -> Result<PreviewServer, String> {
        // La cartella va canonicalizzata subito: è l'ancora dell'anti-traversal.
        let origin = match origin {
            Origin::Folder(p) => {
                let root = p
                    .canonicalize()
                    .map_err(|e| format!("cartella non valida: {e}"))?;
                if !root.is_dir() {
                    return Err("il percorso indicato non è una cartella".into());
                }
                // Senza un `index.html` non c'è niente da mostrare: meglio dirlo subito che aprire
                // l'anteprima su un 404 (il chiamante decide se proporre altro).
                if !root.join("index.html").is_file() {
                    return Err("nessun index.html nella cartella".into());
                }
                // ⚠️ Un progetto FRAMEWORK (vite/next/…) HA un `index.html` nella radice, ma quello
                // rimanda a `/src/main.tsx`: servirlo come file statico dà una PAGINA BIANCA (il
                // browser non sa eseguire il TSX — serve il dev-server che lo transpila).
                // Il segnale che lo distingue da un sito statico è il `package.json`.
                if root.join("package.json").is_file() {
                    return Err(
                        "è un progetto con dipendenze (package.json): serve il suo dev-server, \
                         non può essere servito come sito statico"
                            .into(),
                    );
                }
                Origin::Folder(root)
            }
            Origin::Punto(file) => {
                // Lo stesso criterio della cartella: un punto senza `index.html` non ha una pagina da mostrare, e uno
                // con `package.json` è un progetto che va costruito (Vite, React): dai sorgenti non si ridisegna.
                if !file.contains_key("index.html") {
                    return Err("nessun index.html nel punto".into());
                }
                if file.contains_key("package.json") {
                    return Err(
                        "è un progetto con dipendenze (package.json): va costruito per essere visto, \
                         e dai sorgenti non si può ridisegnare"
                            .into(),
                    );
                }
                Origin::Punto(file)
            }
            Origin::Upstream(u) => {
                // Rifiuta subito un upstream non parsabile (meglio ora che a ogni richiesta).
                reqwest::Url::parse(&u).map_err(|e| format!("URL non valido: {e}"))?;
                // ⚠️ La famiglia loopback NON si fissa qui (#244): all'avvio del proxy il dev-server
                // può non essere ancora in ascolto, e un sondaggio fallito lascerebbe `localhost`
                // ambiguo per SEMPRE. Si sonda alla prima richiesta e si ri-sonda a ogni rifiuto.
                Origin::Upstream(u.trim_end_matches('/').to_string())
            }
        };

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();

        let ctx = Arc::new(Ctx {
            origin,
            bridge,
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none()) // le redirect le vede il browser
                .build()
                .map_err(|e| e.to_string())?,
            upstream_risolto: tokio::sync::RwLock::new(None),
        });

        let handle = tokio::spawn(async move {
            loop {
                let Ok((stream, _)) = listener.accept().await else {
                    break;
                };
                let ctx = ctx.clone();
                tokio::spawn(async move {
                    let io = TokioIo::new(stream);
                    let svc = service_fn(move |req| handle_request(req, ctx.clone()));
                    // `with_upgrades()`: senza, il 101 dell'HMR non verrebbe mai completato.
                    let _ = http1::Builder::new()
                        .serve_connection(io, svc)
                        .with_upgrades()
                        .await;
                });
            }
        });

        Ok(PreviewServer {
            port,
            handle: Some(handle),
        })
    }

    /// L'URL servito, es. `http://127.0.0.1:54321/`.
    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}/", self.port)
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn stop(&mut self) {
        if let Some(h) = self.handle.take() {
            h.abort();
        }
    }
}

impl Drop for PreviewServer {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Niente stack di reqwest in faccia all'utente: nome del posto + causa in due parole.
fn errore_upstream(dove: &str, e: &reqwest::Error) -> String {
    let causa = if e.is_connect() {
        "connessione rifiutata"
    } else if e.is_timeout() {
        "nessuna risposta entro il tempo massimo"
    } else {
        "richiesta fallita"
    };
    format!("{dove} — {causa}")
}

/// **`localhost` è ambiguo**: risolve sia in `127.0.0.1` sia in `::1`. Un dev-server legato alla
/// sola IPv4 (`python -m http.server`) è irraggiungibile se il client sceglie `::1` — e viceversa
/// **Astro/Vite su Node ascoltano a volte SOLO su `[::1]`** (#244, visto su Windows 11): il browser
/// se la cava col fallback IPv6 nativo, un client HTTP no.
///
/// Non indoviniamo: **proviamo la connessione** e teniamo la famiglia che risponde. Se non risponde
/// nessuna — il dev-server non è ancora in ascolto — restituiamo l'URL com'è, **senza memorizzarlo**:
/// chi chiama deve poter ri-sondare (vedi [`Ctx::upstream`]). Fissare la famiglia una volta per tutte
/// all'avvio era il bug #244: bastava aprire l'anteprima prima del dev-server per restare rotti finché
/// il proxy viveva.
async fn disambigua_loopback(mut url: reqwest::Url) -> String {
    if url.host_str() != Some("localhost") {
        return url.to_string();
    }
    let Some(port) = url.port_or_known_default() else {
        return url.to_string();
    };
    for (host, addr) in [("127.0.0.1", "127.0.0.1"), ("[::1]", "::1")] {
        let ok = tokio::time::timeout(
            std::time::Duration::from_millis(400),
            TcpStream::connect((addr, port)),
        )
        .await
        .is_ok_and(|r| r.is_ok());
        if ok {
            let _ = url.set_host(Some(host));
            return url.to_string();
        }
    }
    url.to_string()
}

// ── instradamento ──────────────────────────────────────────────────────────────────────────────

async fn handle_request(
    req: Request<Incoming>,
    ctx: Arc<Ctx>,
) -> Result<Response<Body>, std::convert::Infallible> {
    // Il documento principale finisce a TUTTA PAGINA sotto gli occhi dell'utente: se fallisce, non
    // gli si sbatte in faccia l'errore di reqwest. Le sotto-risorse (css/js/immagini) restano testo:
    // lì l'errore lo legge solo chi apre gli strumenti di sviluppo, ed è giusto che sia crudo.
    let is_document = req
        .headers()
        .get(hyper::header::ACCEPT)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|a| a.contains("text/html"));

    let resp = match ctx.origin.clone() {
        Origin::Folder(root) => serve_file(&req, &root, &ctx.bridge),
        Origin::Punto(file) => serve_punto(&req, &file, &ctx.bridge),
        Origin::Upstream(up) => proxy(req, up, ctx.clone()).await,
    };
    Ok(resp.unwrap_or_else(|msg| {
        if is_document {
            error_page(&msg)
        } else {
            text(StatusCode::BAD_GATEWAY, &msg)
        }
    }))
}

fn text(status: StatusCode, body: &str) -> Response<Body> {
    Response::builder()
        .status(status)
        .header("content-type", "text/plain; charset=utf-8")
        .body(Full::new(Bytes::from(body.to_string())))
        .expect("risposta di testo sempre costruibile")
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Pagina d'errore dell'anteprima: in italiano, dice **cosa fare**, e si adatta al tema di sistema.
/// (Nessun CSS dell'app: qui siamo in un iframe di un'altra origine, i nostri token non arrivano.)
///
/// Lo `<script>` non è un vezzo: la pagina **promette** all'utente che si ricaricherà da sola appena
/// il server risponde. Prima era HTML statico e quella promessa era falsa — la pagina restava lì per
/// sempre, e nella toolbar non c'era nemmeno un pulsante per ricaricare a mano (#275). O la si
/// mantiene, o si cambia il testo: un fallback che mente è il peggiore dei due mondi.
fn error_page(msg: &str) -> Response<Body> {
    let body = format!(
        r#"<!doctype html><html lang="it"><head><meta charset="utf-8">
<title>Anteprima non disponibile</title><style>
:root {{ color-scheme: light dark; }}
body {{ margin:0; min-height:100vh; display:grid; place-items:center; padding:2rem;
  font: 400 15px/1.6 system-ui, sans-serif; text-align:center;
  background:#fbfbfd; color:#1c1c22; }}
main {{ max-width: 42ch; }}
h1 {{ margin:0 0 .5rem; font-size:1.15rem; font-weight:600; }}
p {{ margin:0 0 .75rem; color:#5b5b66; }}
code {{ font-size:.85em; word-break:break-all; }}
@media (prefers-color-scheme: dark) {{
  body {{ background:#141418; color:#f2f2f5; }}
  p {{ color:#a0a0ad; }}
}}
</style></head><body><main>
<h1>L'anteprima non riesce a raggiungere il progetto</h1>
<p>Il server del progetto sembra spento. Avvialo dal pannello Anteprima, oppure chiedi
all'assistente di riavviarlo: appena risponde, questa pagina si ricarica.</p>
<p><code>{}</code></p>
</main>
<script>
// Bussiamo al nostro stesso URL: finché il progetto è spento il proxy rimanda questa pagina con
// 502 (`r.ok` falso) e non succede niente; appena risponde davvero, ricarichiamo. `no-store` o la
// webview ci servirebbe la sua copia in cache e non ce ne accorgeremmo mai.
setInterval(function () {{
  fetch(location.href, {{ method: 'HEAD', cache: 'no-store' }})
    .then(function (r) {{ if (r.ok) location.reload(); }})
    .catch(function () {{}});
}}, 1500);
</script>
</body></html>"#,
        escape_html(msg)
    );
    Response::builder()
        .status(StatusCode::BAD_GATEWAY)
        .header("content-type", "text/html; charset=utf-8")
        .body(Full::new(Bytes::from(body)))
        .expect("pagina d'errore sempre costruibile")
}

// ── modo cartella ──────────────────────────────────────────────────────────────────────────────

fn serve_file(
    req: &Request<Incoming>,
    root: &Path,
    bridge: &str,
) -> Result<Response<Body>, String> {
    let Some(path) = resolve_safe(root, req.uri().path()) else {
        return Ok(text(StatusCode::FORBIDDEN, "Forbidden"));
    };
    let Ok(bytes) = std::fs::read(&path) else {
        return Ok(text(StatusCode::NOT_FOUND, "Not Found"));
    };
    let ct = content_type(&path);

    // HTML → ci mettiamo dentro il bridge.
    if ct == Some(HTML) && !bridge.is_empty() {
        let html = String::from_utf8_lossy(&bytes);
        let injected = inject_bridge(&html, bridge);
        return Response::builder()
            .status(StatusCode::OK)
            .header("content-type", HTML)
            .body(Full::new(Bytes::from(injected)))
            .map_err(|e| e.to_string());
    }

    let mut b = Response::builder().status(StatusCode::OK);
    if let Some(ct) = ct {
        b = b.header("content-type", ct);
    }
    b.body(Full::new(Bytes::from(bytes)))
        .map_err(|e| e.to_string())
}

/// Il percorso di una richiesta come chiave dell'elenco di un punto: `a/b.css`, mai `..`, mai radici. Una cartella (o la
/// radice) è il suo `index.html`. `None` = tentativo di fuga (403).
fn chiave_del_punto(file: &BTreeMap<String, PathBuf>, url: &str) -> Option<String> {
    let path = url.split(['?', '#']).next().unwrap_or("");
    let decoded = percent_decode(path);
    let mut parti: Vec<String> = Vec::new();
    for comp in Path::new(decoded.trim_start_matches('/')).components() {
        match comp {
            Component::Normal(c) => parti.push(c.to_str()?.to_string()),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    let chiave = parti.join("/");
    if chiave.is_empty() {
        return Some("index.html".into());
    }
    let cartella = format!("{chiave}/");
    if !file.contains_key(&chiave) && file.keys().any(|k| k.starts_with(&cartella)) {
        return Some(format!("{cartella}index.html"));
    }
    Some(chiave)
}

/// Serve un file com'era in un punto (#387). Sola lettura: nessuna scrittura, nessun accesso fuori dall'elenco.
fn serve_punto(
    req: &Request<Incoming>,
    file: &BTreeMap<String, PathBuf>,
    bridge: &str,
) -> Result<Response<Body>, String> {
    let Some(chiave) = chiave_del_punto(file, req.uri().path()) else {
        return Ok(text(StatusCode::FORBIDDEN, "Forbidden"));
    };
    let Some(dove) = file.get(&chiave) else {
        return Ok(text(StatusCode::NOT_FOUND, "Not Found"));
    };
    let Ok(bytes) = std::fs::read(dove) else {
        return Ok(text(StatusCode::NOT_FOUND, "Not Found"));
    };
    // il tipo viene dal nome nel sito, non dal file dell'archivio (che si chiama come la sua impronta)
    let ct = content_type(Path::new(&chiave));
    if ct == Some(HTML) && !bridge.is_empty() {
        let html = String::from_utf8_lossy(&bytes);
        return Response::builder()
            .status(StatusCode::OK)
            .header("content-type", HTML)
            .body(Full::new(Bytes::from(inject_bridge(&html, bridge))))
            .map_err(|e| e.to_string());
    }
    let mut b = Response::builder().status(StatusCode::OK);
    if let Some(ct) = ct {
        b = b.header("content-type", ct);
    }
    b.body(Full::new(Bytes::from(bytes))).map_err(|e| e.to_string())
}

// ── modo proxy ─────────────────────────────────────────────────────────────────────────────────

/// Header "hop-by-hop": riguardano la singola connessione e NON vanno inoltrati.
/// `content-length`/`content-encoding` li togliamo perché reqwest ha già decompresso il corpo e noi
/// lo possiamo aver riscritto (iniezione) → i valori originali sarebbero bugie.
const HOP_BY_HOP: &[&str] = &[
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "content-length",
    "content-encoding",
];

fn is_websocket(req: &Request<Incoming>) -> bool {
    req.headers()
        .get("upgrade")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("websocket"))
}

async fn proxy(
    mut req: Request<Incoming>,
    base: String,
    ctx: Arc<Ctx>,
) -> Result<Response<Body>, String> {
    let upstream = ctx.upstream(&base).await;

    if is_websocket(&req) {
        return relay_websocket(&mut req, &upstream, &base, &ctx).await;
    }

    // Copiato (non preso in prestito): `req` viene consumato più sotto per il corpo.
    let path_q: String = req
        .uri()
        .path_and_query()
        .map(|p| p.as_str())
        .unwrap_or("/")
        .to_string();

    let method = reqwest::Method::from_bytes(req.method().as_str().as_bytes())
        .map_err(|e| e.to_string())?;
    // Header e corpo si raccolgono UNA volta: servono a entrambi i tentativi (il corpo, una volta
    // consumato, non si rilegge).
    let headers: Vec<(String, Vec<u8>)> = req
        .headers()
        .iter()
        .filter(|(k, _)| {
            let name = k.as_str().to_ascii_lowercase();
            // `host` va rifatto dal client sull'upstream, non copiato dal nostro.
            !HOP_BY_HOP.contains(&name.as_str()) && name != "host"
        })
        .map(|(k, v)| (k.as_str().to_string(), v.as_bytes().to_vec()))
        .collect();
    let body = req
        .into_body()
        .collect()
        .await
        .map_err(|e| e.to_string())?
        .to_bytes();

    let invia = |dove: &str| {
        let mut out = ctx.client.request(method.clone(), format!("{dove}{path_q}"));
        for (k, v) in &headers {
            out = out.header(k.as_str(), v.as_slice());
        }
        if !body.is_empty() {
            out = out.body(body.to_vec());
        }
        out.send()
    };

    let up = match invia(&upstream).await {
        Ok(r) => r,
        // #244: «connessione rifiutata» può voler dire soltanto che stiamo bussando alla famiglia
        // loopback sbagliata — il dev-server (Astro/Vite su Node) può ascoltare SOLO su `[::1]`, o
        // essere ripartito sull'altra famiglia. Scordiamo la famiglia sondata e ritentiamo una volta:
        // se la nuova sonda dà lo stesso posto, il rifiuto è vero e l'errore esce.
        Err(e) if e.is_connect() => {
            ctx.scorda_upstream().await;
            let secondo = ctx.upstream(&base).await;
            if secondo == upstream {
                return Err(format!("{upstream} — connessione rifiutata"));
            }
            invia(&secondo).await.map_err(|e| errore_upstream(&secondo, &e))?
        }
        Err(e) => return Err(errore_upstream(&upstream, &e)),
    };

    let status = StatusCode::from_u16(up.status().as_u16()).map_err(|e| e.to_string())?;
    let is_html = up
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.to_ascii_lowercase().contains("text/html"));

    let mut b = Response::builder().status(status);
    for (k, v) in up.headers() {
        if HOP_BY_HOP.contains(&k.as_str().to_ascii_lowercase().as_str()) {
            continue;
        }
        b = b.header(k.as_str(), v.as_bytes());
    }

    let bytes = up.bytes().await.map_err(|e| e.to_string())?;
    let out_body = if is_html && !ctx.bridge.is_empty() {
        let html = String::from_utf8_lossy(&bytes);
        Bytes::from(inject_bridge(&html, &ctx.bridge))
    } else {
        bytes
    };
    b.body(Full::new(out_body)).map_err(|e| e.to_string())
}

/// Apre la socket verso l'upstream per l'upgrade.
///
/// ⚠️ `socket_addrs()`, **non** `host_str()`: per un upstream IPv6 `host_str()` restituisce l'host
/// fra parentesi quadre (`[::1]`), e `TcpStream::connect(("[::1]", porta))` prova a risolverlo come
/// se fosse un nome DNS — cosa che non è. Con `host_str()` il relay verso un dev-server in ascolto
/// solo su `[::1]` (Astro, Vite) non poteva funzionare **mai**, su nessuna piattaforma: l'HMR era
/// morto in partenza, non «dopo un riavvio» (#275).
///
/// L'errore resta un `io::Error` — e non diventa subito una `String` — per un motivo solo: chi
/// chiama deve poter distinguere «connessione rifiutata» (= stiamo bussando alla famiglia loopback
/// sbagliata, si ritenta) da qualunque altro guasto.
async fn apri_upstream(upstream: &str) -> Result<TcpStream, std::io::Error> {
    let invalido = |e: String| std::io::Error::new(std::io::ErrorKind::InvalidInput, e);
    let url = reqwest::Url::parse(upstream).map_err(|e| invalido(e.to_string()))?;
    let addrs = url
        .socket_addrs(|| None)
        .map_err(|e| invalido(format!("upstream non risolvibile: {e}")))?;
    TcpStream::connect(&addrs[..]).await
}

/// Relay trasparente del WebSocket (l'HMR di vite). Non parliamo il protocollo: dopo il `101`
/// copiamo i byte nei due sensi. Così l'hot-reload continua a funzionare attraverso il proxy.
async fn relay_websocket(
    req: &mut Request<Incoming>,
    upstream: &str,
    base: &str,
    ctx: &Arc<Ctx>,
) -> Result<Response<Body>, String> {
    // ⚠️ Il secondo tentativo può riuscire su un upstream DIVERSO dal primo: da qui in poi si usa
    // `upstream`, quello che ha davvero risposto, o l'header `Host` andrebbe all'indirizzo sbagliato.
    let (mut server, upstream) = match apri_upstream(upstream).await {
        Ok(s) => (s, upstream.to_string()),
        // #275: identico al ramo HTTP qui sopra, e per la stessa ragione — la famiglia loopback in
        // cache può essere quella sbagliata, tipicamente dopo un riavvio del dev-server. Senza
        // questo ritentativo l'HMR moriva in silenzio: l'anteprima restava lì, immobile, e
        // l'utente non aveva modo di sapere perché le sue modifiche non comparivano.
        Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => {
            ctx.scorda_upstream().await;
            let secondo = ctx.upstream(base).await;
            if secondo == upstream {
                return Err(format!("{upstream} — connessione rifiutata"));
            }
            let s = apri_upstream(&secondo)
                .await
                .map_err(|e| format!("connessione all'upstream fallita: {e}"))?;
            (s, secondo)
        }
        Err(e) => return Err(format!("connessione all'upstream fallita: {e}")),
    };

    let url = reqwest::Url::parse(&upstream).map_err(|e| e.to_string())?;
    let host = url.host_str().ok_or("upstream senza host")?;
    let port = url
        .port_or_known_default()
        .ok_or("upstream senza porta")?;

    // Ricostruiamo la richiesta di upgrade e la mandiamo pari pari all'upstream.
    let path_q = req
        .uri()
        .path_and_query()
        .map(|p| p.as_str())
        .unwrap_or("/");
    let mut raw = format!("GET {path_q} HTTP/1.1\r\n");
    for (k, v) in req.headers() {
        if k.as_str().eq_ignore_ascii_case("host") {
            continue;
        }
        raw.push_str(&format!(
            "{}: {}\r\n",
            k.as_str(),
            String::from_utf8_lossy(v.as_bytes())
        ));
    }
    raw.push_str(&format!("Host: {host}:{port}\r\n\r\n"));
    server
        .write_all(raw.as_bytes())
        .await
        .map_err(|e| e.to_string())?;

    // Leggiamo la risposta dell'upstream fino alla fine degli header. ⚠️ Nello stesso buffer
    // possono già esserci i primi frame WebSocket: NON vanno persi → li giriamo al client.
    let mut buf = Vec::with_capacity(1024);
    let head_end = loop {
        let mut chunk = [0u8; 1024];
        let n = server.read(&mut chunk).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("l'upstream ha chiuso durante l'upgrade".into());
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(i) = find_head_end(&buf) {
            break i;
        }
        if buf.len() > 64 * 1024 {
            return Err("header di upgrade troppo grandi".into());
        }
    };

    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let leftover = buf[head_end..].to_vec();
    if !head.starts_with("HTTP/1.1 101") {
        return Err(format!(
            "l'upstream non ha accettato l'upgrade: {}",
            head.lines().next().unwrap_or("")
        ));
    }

    // Costruiamo il nostro 101 con gli header dell'upstream (Sec-WebSocket-Accept incluso).
    let mut b = Response::builder().status(StatusCode::SWITCHING_PROTOCOLS);
    for line in head.lines().skip(1) {
        if let Some((k, v)) = line.split_once(':') {
            b = b.header(k.trim(), v.trim());
        }
    }
    let resp = b
        .body(Full::new(Bytes::new()))
        .map_err(|e| e.to_string())?;

    // Dopo che hyper ha completato l'upgrade lato client, ponte fra le due socket.
    let upgrade = hyper::upgrade::on(req);
    tokio::spawn(async move {
        let Ok(upgraded) = upgrade.await else { return };
        let mut client = TokioIo::new(upgraded);
        if !leftover.is_empty() && client.write_all(&leftover).await.is_err() {
            return;
        }
        let _ = tokio::io::copy_bidirectional(&mut client, &mut server).await;
    });

    Ok(resp)
}

fn find_head_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4)
}

// ── iniezione del bridge ───────────────────────────────────────────────────────────────────────

const HTML: &str = "text/html; charset=utf-8";

/// Infila il bridge in fondo al `<body>` (DOM già parsato). Se non c'è un `</body>`, ripiega su
/// `</html>`, e in ultima istanza accoda. Il confronto è case-insensitive ma gli indici restano
/// validi: `to_ascii_lowercase` non cambia la lunghezza in byte dell'UTF-8.
pub fn inject_bridge(html: &str, bridge: &str) -> String {
    let tag = format!("\n<script data-reasonance-bridge>\n{bridge}\n</script>\n");
    let lower = html.to_ascii_lowercase();
    let at = lower
        .rfind("</body>")
        .or_else(|| lower.rfind("</html>"));
    match at {
        Some(i) => {
            let mut out = String::with_capacity(html.len() + tag.len());
            out.push_str(&html[..i]);
            out.push_str(&tag);
            out.push_str(&html[i..]);
            out
        }
        None => format!("{html}{tag}"),
    }
}

// ── risoluzione sicura dei path (invariata: era già corretta e testata) ────────────────────────

/// Risolve un path URL su un file dentro `root`, in sicurezza. `Some(percorso)` se è contenuto
/// nella radice (NON garantisce che esista: il 404 lo fa chi apre il file), `None` se tenta di
/// uscire (→ 403). `root` deve essere già canonicalizzato.
fn resolve_safe(root: &Path, url: &str) -> Option<PathBuf> {
    // Via query string e fragment, poi percent-decode (così `%2e%2e` torna `..` ed è intercettato).
    let path = url.split(['?', '#']).next().unwrap_or("");
    let decoded = percent_decode(path);
    let rel = decoded.trim_start_matches('/');

    // Ricostruisci componente per componente, rifiutando traversal e prefissi assoluti.
    let mut out = root.to_path_buf();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(c) => out.push(c),
            Component::CurDir => {}
            // `..`, root (`/`) o prefisso (`C:\`) → tentativo di fuga.
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }

    // Una directory → il suo index.html.
    let candidate = if out.is_dir() {
        out.join("index.html")
    } else {
        out
    };

    // Difesa in profondità: se il file esiste, canonicalizza e pretendi che resti sotto la radice
    // (blocca symlink che puntano fuori). Se non esiste ancora, lascia il 404 a chi apre il file.
    match candidate.canonicalize() {
        Ok(real) => real.starts_with(root).then_some(real),
        Err(_) => Some(candidate),
    }
}

/// Percent-decoding minimale per i path URL (`%XX` → byte). Sequenze incomplete/non valide restano
/// letterali. Evita una dipendenza in più; serve solo a riportare `%2e` ecc. al carattere.
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2]))
        {
            out.push((h << 4) | l);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Content-Type per le estensioni comuni. `None` → lascia decidere il browser.
fn content_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "html" | "htm" => HTML,
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "txt" => "text/plain; charset=utf-8",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    static SEQ: AtomicU32 = AtomicU32::new(0);

    fn temp_site(files: &[(&str, &str)]) -> PathBuf {
        let n = SEQ.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("reasonance_prev_{}_{}", std::process::id(), n));
        let _ = std::fs::remove_dir_all(&dir);
        for (rel, body) in files {
            let full = dir.join(rel);
            std::fs::create_dir_all(full.parent().unwrap()).unwrap();
            std::fs::write(full, body).unwrap();
        }
        dir.canonicalize().unwrap()
    }

    // ── anti-traversal (invariati) ──

    #[test]
    fn resolve_root_serves_index() {
        let root = temp_site(&[("index.html", "<h1>ciao</h1>")]);
        assert_eq!(resolve_safe(&root, "/").unwrap(), root.join("index.html"));
    }

    #[test]
    fn resolve_directory_serves_its_index() {
        let root = temp_site(&[("sub/index.html", "<p>sub</p>")]);
        assert_eq!(
            resolve_safe(&root, "/sub").unwrap(),
            root.join("sub").join("index.html")
        );
    }

    #[test]
    fn resolve_rejects_dotdot_traversal() {
        let root = temp_site(&[("index.html", "x")]);
        assert!(resolve_safe(&root, "/../Cargo.toml").is_none());
        assert!(resolve_safe(&root, "/sub/../../secret").is_none());
    }

    #[test]
    fn resolve_rejects_encoded_traversal() {
        let root = temp_site(&[("index.html", "x")]);
        assert!(resolve_safe(&root, "/%2e%2e%2fCargo.toml").is_none());
        assert!(resolve_safe(&root, "/%2e%2e/etc/passwd").is_none());
    }

    #[test]
    fn content_type_for_common_extensions() {
        assert_eq!(content_type(Path::new("a/index.html")), Some(HTML));
        assert_eq!(
            content_type(Path::new("a/app.JS")),
            Some("text/javascript; charset=utf-8")
        );
        assert_eq!(content_type(Path::new("a/data.bin")), None);
    }

    // ── iniezione del bridge ──

    #[test]
    fn inietta_in_fondo_al_body() {
        let out = inject_bridge("<html><body><h1>ciao</h1></body></html>", "BRIDGE");
        assert!(out.contains("BRIDGE"));
        // deve stare PRIMA di </body>
        assert!(out.find("BRIDGE").unwrap() < out.find("</body>").unwrap());
    }

    #[test]
    fn inietta_anche_senza_body_o_html() {
        assert!(inject_bridge("<h1>frammento</h1>", "BRIDGE").contains("BRIDGE"));
        let out = inject_bridge("<HTML><BODY>x</BODY></HTML>", "BRIDGE"); // case-insensitive
        assert!(out.find("BRIDGE").unwrap() < out.find("</BODY>").unwrap());
    }

    // ── modo cartella, dal vivo ──

    async fn get(port: u16, path: &str) -> (u16, String) {
        let r = reqwest::get(format!("http://127.0.0.1:{port}{path}"))
            .await
            .unwrap();
        let s = r.status().as_u16();
        (s, r.text().await.unwrap())
    }

    #[tokio::test]
    async fn cartella_serve_index_con_bridge_e_blocca_il_traversal() {
        let root = temp_site(&[
            ("index.html", "<html><body><h1>home</h1></body></html>"),
            ("style.css", "body{color:red}"),
        ]);
        let s = PreviewServer::start(Origin::Folder(root.clone()), "BRIDGE_JS".into())
            .await
            .unwrap();
        let port = s.port();

        // L'HTML esce col bridge dentro.
        let (code, body) = get(port, "/").await;
        assert_eq!(code, 200);
        assert!(body.contains("home"));
        assert!(body.contains("BRIDGE_JS"), "il bridge non è stato iniettato");

        // Il CSS esce intatto (niente iniezione fuori dall'HTML).
        let (code, body) = get(port, "/style.css").await;
        assert_eq!(code, 200);
        assert!(body.contains("color:red"));
        assert!(!body.contains("BRIDGE_JS"));

        // Traversal → 403.
        assert_eq!(get(port, "/%2e%2e%2fCargo.toml").await.0, 403);
        // Mancante → 404.
        assert_eq!(get(port, "/nope.html").await.0, 404);

        let _ = std::fs::remove_dir_all(&root);
    }

    /// ⚠️ REGRESSIONE del collaudo 0.0.33. Un dev-server legato alla **sola IPv4** (`python -m
    /// http.server`, il caso più comune) + upstream scritto `localhost` = il client poteva scegliere
    /// `::1` e fallire: l'anteprima diceva «non risponde» mentre il server era acceso. Qui il socket
    /// ascolta SOLO su 127.0.0.1: se `disambigua_loopback` non provasse davvero la connessione,
    /// l'URL resterebbe ambiguo e il bug tornerebbe.
    #[tokio::test]
    async fn localhost_ambiguo_viene_risolto_sulla_famiglia_che_risponde_davvero() {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap(); // solo IPv4, di proposito
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                if l.accept().await.is_err() {
                    break;
                }
            }
        });

        let risolto = disambigua_loopback(
            reqwest::Url::parse(&format!("http://localhost:{port}/")).unwrap(),
        )
        .await;
        assert!(
            !risolto.contains("localhost"),
            "URL ancora ambiguo: {risolto}"
        );
        assert!(risolto.starts_with(&format!("http://127.0.0.1:{port}")), "{risolto}");
    }

    fn ctx_di_prova(base: &str) -> Ctx {
        Ctx {
            origin: Origin::Upstream(base.to_string()),
            bridge: String::new(),
            client: reqwest::Client::new(),
            upstream_risolto: tokio::sync::RwLock::new(None),
        }
    }

    /// ⚠️ REGRESSIONE #244 (collaudo 0.0.37 su Windows 11), **e leggere la nota sulla piattaforma**.
    ///
    /// Il difetto non era la famiglia loopback: era **il momento**. Il sondaggio girava una volta
    /// sola, all'avvio del proxy → aprire l'anteprima **prima** di `npm run dev` lasciava `localhost`
    /// ambiguo per tutta la vita del `PreviewServer`, e con Astro/Vite in ascolto solo su `[::1]` la
    /// pagina restava «connessione rifiutata» anche a dev-server pronto da un pezzo.
    ///
    /// 🐧 **Perché questo test guarda la CACHE e non il transito HTTP.** Su Linux `/etc/hosts` mappa
    /// `localhost` su entrambe le famiglie e **reqwest ripiega da solo su `::1`** (verificato: un GET
    /// a `localhost` verso un server solo-IPv6 risponde 200). Un test end-to-end sarebbe quindi verde
    /// **anche col bug**, cioè non proverebbe niente — ed è anche il motivo per cui #244 si vede solo
    /// su Windows. Qui si verifica ciò che il fix cambia davvero: che una famiglia **non risolta** non
    /// venga mai memorizzata, e che il sondaggio si ripeta.
    #[tokio::test]
    async fn una_famiglia_non_risolta_non_viene_mai_memorizzata() {
        let port = {
            let l = TcpListener::bind("[::1]:0").await.unwrap();
            l.local_addr().unwrap().port() // il listener muore qui → porta libera
        };
        let base = format!("http://localhost:{port}");
        let ctx = ctx_di_prova(&base);

        // 1) Dev-server non ancora in ascolto: la sonda non conclude nulla.
        let primo = ctx.upstream(&base).await;
        assert!(primo.contains("localhost"), "niente da risolvere, resta com'è: {primo}");
        assert!(
            ctx.upstream_risolto.read().await.is_none(),
            "un `localhost` NON risolto non va messo in cache: memorizzarlo era il bug #244 — \
             il proxy restava condannato a un host ambiguo per sempre"
        );

        // 2) Ora il dev-server c'è, e ascolta SOLO su IPv6 (niente 127.0.0.1: è il punto).
        let l = TcpListener::bind(format!("[::1]:{port}")).await.unwrap();
        tokio::spawn(async move { while l.accept().await.is_ok() {} });

        // 3) La sonda si ripete e stavolta lo trova: riaggancio senza riavviare nulla.
        let secondo = ctx.upstream(&base).await;
        assert_eq!(secondo, format!("http://[::1]:{port}"), "doveva agganciare l'IPv6");
        assert!(
            ctx.upstream_risolto.read().await.is_some(),
            "risolta: da qui in poi si riusa, senza risondare a ogni richiesta"
        );
    }

    /// Il ritentativo non deve trasformarsi in una sonda a ogni richiesta: una volta trovata la
    /// famiglia, la si riusa. (E `scorda_upstream` è ciò che permette al rifiuto di riaprire il gioco.)
    #[tokio::test]
    async fn una_volta_risolta_la_famiglia_si_riusa_e_si_puo_scordare() {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move { while l.accept().await.is_ok() {} });

        let base = format!("http://localhost:{port}");
        let ctx = ctx_di_prova(&base);

        assert_eq!(ctx.upstream(&base).await, format!("http://127.0.0.1:{port}"));
        assert!(ctx.upstream_risolto.read().await.is_some());

        ctx.scorda_upstream().await;
        assert!(
            ctx.upstream_risolto.read().await.is_none(),
            "dopo un rifiuto la famiglia va rimessa in discussione"
        );
    }

    /// Il rifiuto VERO deve restare un rifiuto: il ritentativo non deve mascherare un upstream morto.
    #[tokio::test]
    async fn se_non_risponde_nessuna_famiglia_l_errore_resta() {
        let libera = {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            l.local_addr().unwrap().port()
        };
        let s = PreviewServer::start(
            Origin::Upstream(format!("http://localhost:{libera}")),
            String::new(),
        )
        .await
        .unwrap();
        let r = reqwest::get(s.url()).await.unwrap();
        assert_eq!(r.status(), 502, "un upstream davvero morto deve dare 502");
    }

    #[tokio::test]
    async fn un_host_non_loopback_non_viene_toccato() {
        // Un sito in cloud non c'entra nulla con l'ambiguità di localhost: giù le mani.
        let u = reqwest::Url::parse("https://esempio.it/app").unwrap();
        assert_eq!(disambigua_loopback(u).await, "https://esempio.it/app");
    }

    /// La pagina d'errore che l'utente vede a TUTTA PAGINA dev'essere in italiano e dirgli cosa
    /// fare, non vomitargli addosso l'errore di reqwest (feedback del collaudo).
    #[tokio::test]
    async fn se_l_upstream_e_spento_l_iframe_riceve_una_pagina_d_errore_umana() {
        // Porta chiusa: nessuno in ascolto.
        let libera = {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            l.local_addr().unwrap().port() // il listener muore qui → porta libera
        };
        let s = PreviewServer::start(
            Origin::Upstream(format!("http://127.0.0.1:{libera}")),
            String::new(),
        )
        .await
        .unwrap();

        let r = reqwest::Client::new()
            .get(format!("http://127.0.0.1:{}/", s.port()))
            .header("accept", "text/html")
            .send()
            .await
            .unwrap();
        assert_eq!(r.status().as_u16(), 502);
        let body = r.text().await.unwrap();
        assert!(body.contains("<!doctype html>"), "non è una pagina: {body}");
        assert!(body.contains("L'anteprima non riesce a raggiungere il progetto"));
        assert!(body.contains("connessione rifiutata"));
        assert!(
            !body.contains("error sending request"),
            "errore grezzo di reqwest in faccia all'utente: {body}"
        );
    }

    // ── modo proxy, dal vivo (contro un finto "dev-server") ──

    /// Finto upstream: risponde HTML su `/`, CSS su `/a.css`.
    async fn fake_upstream() -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let Ok((mut s, _)) = l.accept().await else {
                    return;
                };
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let resp: &[u8] = if req.starts_with("GET /a.css") {
                        b"HTTP/1.1 200 OK\r\nContent-Type: text/css\r\nContent-Length: 4\r\nConnection: close\r\n\r\nx{}\n"
                    } else {
                        b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 40\r\nConnection: close\r\n\r\n<html><body><p>upstream</p></body></html>"
                    };
                    let _ = s.write_all(resp).await;
                });
            }
        });
        port
    }

    #[tokio::test]
    async fn proxy_inoltra_e_inietta_solo_nell_html() {
        let up = fake_upstream().await;
        let s = PreviewServer::start(
            Origin::Upstream(format!("http://127.0.0.1:{up}")),
            "BRIDGE_JS".into(),
        )
        .await
        .unwrap();
        let port = s.port();

        // HTML dell'upstream → arriva col bridge dentro.
        let (code, body) = get(port, "/").await;
        assert_eq!(code, 200);
        assert!(body.contains("upstream"));
        assert!(body.contains("BRIDGE_JS"), "il bridge non è stato iniettato nel proxy");

        // Non-HTML → intatto.
        let (code, body) = get(port, "/a.css").await;
        assert_eq!(code, 200);
        assert!(!body.contains("BRIDGE_JS"));
    }

    /// Un progetto vite/next HA un `index.html` nella radice — ma rimanda a `/src/main.tsx`.
    /// Servirlo come sito statico darebbe una PAGINA BIANCA (il browser non esegue il TSX).
    /// Deve rifiutare, così il chiamante ripiega sul dev-server invece di mostrare una pagina rotta.
    #[tokio::test]
    async fn rifiuta_un_progetto_framework_come_sito_statico() {
        let root = temp_site(&[
            (
                "index.html",
                "<html><body><div id=\"root\"></div><script type=\"module\" src=\"/src/main.tsx\"></script></body></html>",
            ),
            ("package.json", "{\"name\":\"app\"}"),
            ("src/main.tsx", "export const x: number = 1;"),
        ]);
        let err = PreviewServer::start(Origin::Folder(root.clone()), String::new())
            .await
            .unwrap_err();
        assert!(err.contains("dev-server"), "messaggio poco chiaro: {err}");

        // Senza package.json (sito statico vero) invece va servito.
        let statico = temp_site(&[("index.html", "<html><body>ciao</body></html>")]);
        assert!(PreviewServer::start(Origin::Folder(statico.clone()), String::new())
            .await
            .is_ok());

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&statico);
    }

    /// #387 — «Guarda com'era»: un punto di ripristino si serve in sola lettura, a elenco chiuso. I file stanno
    /// nell'archivio con il nome della loro impronta: il tipo viene dal nome nel sito, la strada fuori dall'elenco non c'è.
    #[tokio::test]
    async fn il_punto_si_serve_a_elenco_chiuso_e_in_sola_lettura() {
        let archivio = temp_site(&[
            ("ab/cdef1", "<html><body><h1>com'era</h1><link rel=\"stylesheet\" href=\"css/stile.css\"></body></html>"),
            ("ab/cdef2", "h1{color:red}"),
            ("ab/cdef3", "SEGRETO fuori dall'elenco"),
        ]);
        let elenco: BTreeMap<String, PathBuf> = [
            ("index.html", "ab/cdef1"),
            ("css/stile.css", "ab/cdef2"),
            ("blog/index.html", "ab/cdef1"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), archivio.join(v)))
        .collect();
        let s = PreviewServer::start(Origin::Punto(elenco), "BRIDGE_JS".into()).await.unwrap();
        let port = s.port();

        let (code, body) = get(port, "/").await;
        assert_eq!(code, 200);
        assert!(body.contains("com'era") && body.contains("BRIDGE_JS"));
        // il tipo viene dal nome nel sito: il file dell'archivio non ha estensione
        let r = reqwest::get(format!("http://127.0.0.1:{port}/css/stile.css")).await.unwrap();
        assert_eq!(r.headers()["content-type"], "text/css; charset=utf-8");
        assert!(r.text().await.unwrap().contains("color:red"));
        // una cartella è il suo index.html
        assert_eq!(get(port, "/blog").await.0, 200);
        // fuori dall'elenco non c'è niente: l'archivio non si legge per nome, e il traversal è 403
        assert_eq!(get(port, "/ab/cdef3").await.0, 404);
        assert_eq!(get(port, "/%2e%2e%2fab%2fcdef3").await.0, 403);
        // sola lettura: un POST non cambia niente (il server non ha altro che file da leggere)
        let c = reqwest::Client::new();
        let r = c.post(format!("http://127.0.0.1:{port}/css/stile.css")).body("x").send().await.unwrap();
        assert_eq!(r.status().as_u16(), 200);
        assert_eq!(std::fs::read_to_string(archivio.join("ab/cdef2")).unwrap(), "h1{color:red}");

        let _ = std::fs::remove_dir_all(&archivio);
    }

    #[tokio::test]
    async fn un_punto_senza_pagina_o_da_costruire_non_si_serve() {
        let senza = PreviewServer::start(Origin::Punto(BTreeMap::new()), String::new()).await.unwrap_err();
        assert!(senza.contains("index.html"), "{senza}");
        let elenco: BTreeMap<String, PathBuf> = [("index.html", "x"), ("package.json", "y")]
            .into_iter()
            .map(|(k, v)| (k.to_string(), PathBuf::from(v)))
            .collect();
        let da_costruire = PreviewServer::start(Origin::Punto(elenco), String::new()).await.unwrap_err();
        assert!(da_costruire.contains("va costruito"), "{da_costruire}");
    }

    #[tokio::test]
    async fn proxy_upstream_morto_da_502_non_panica() {
        // Porta chiusa: il proxy deve rispondere 502, non esplodere.
        let s = PreviewServer::start(Origin::Upstream("http://127.0.0.1:1".into()), String::new())
            .await
            .unwrap();
        assert_eq!(get(s.port(), "/").await.0, 502);
    }

    /// L'HMR di vite passa da un WebSocket. Il proxy non parla il protocollo: dopo il 101 deve
    /// limitarsi a rilanciare i byte nei due sensi. Qui: finto upstream che accetta l'upgrade e fa
    /// da eco; verifichiamo che i byte tornino indietro ATTRAVERSO il proxy (in entrambe le
    /// direzioni), e che i frame già presenti nel buffer del 101 non vadano persi.
    #[tokio::test]
    async fn relay_websocket_passa_i_byte_nei_due_sensi() {
        // Upstream: risponde 101 + "HELLO" subito (byte accodati agli header!), poi fa eco.
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let up = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut buf = [0u8; 2048];
            let _ = s.read(&mut buf).await;
            // 101 + payload nello STESSO write: è il caso insidioso (i byte dopo \r\n\r\n).
            let _ = s
                .write_all(
                    b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\nHELLO",
                )
                .await;
            // eco di quanto arriva dal client
            loop {
                let n = match s.read(&mut buf).await {
                    Ok(0) | Err(_) => return,
                    Ok(n) => n,
                };
                if s.write_all(&buf[..n]).await.is_err() {
                    return;
                }
            }
        });

        let srv = PreviewServer::start(
            Origin::Upstream(format!("http://127.0.0.1:{up}")),
            String::new(),
        )
        .await
        .unwrap();

        // Client grezzo verso il PROXY: chiede l'upgrade.
        let mut c = TcpStream::connect(("127.0.0.1", srv.port())).await.unwrap();
        c.write_all(
            b"GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n",
        )
        .await
        .unwrap();

        // Leggiamo il 101 e ciò che segue.
        let mut got = Vec::new();
        let mut chunk = [0u8; 512];
        // Attendiamo header + "HELLO" (i byte accodati al 101 NON devono perdersi).
        loop {
            let n = tokio::time::timeout(std::time::Duration::from_secs(5), c.read(&mut chunk))
                .await
                .expect("timeout sul 101")
                .unwrap();
            assert!(n > 0, "il proxy ha chiuso");
            got.extend_from_slice(&chunk[..n]);
            let s = String::from_utf8_lossy(&got);
            if s.contains("101") && s.contains("HELLO") {
                break;
            }
        }

        // Ora il canale è trasparente: mandiamo byte, devono tornare (eco dell'upstream).
        c.write_all(b"PING").await.unwrap();
        let mut echo = Vec::new();
        loop {
            let n = tokio::time::timeout(std::time::Duration::from_secs(5), c.read(&mut chunk))
                .await
                .expect("timeout sull'eco")
                .unwrap();
            assert!(n > 0, "il proxy ha chiuso durante l'eco");
            echo.extend_from_slice(&chunk[..n]);
            if echo.windows(4).any(|w| w == b"PING") {
                break;
            }
        }
    }

    /// ⚠️ REGRESSIONE #275. Il ramo HTTP, su «connessione rifiutata», scordava la famiglia loopback
    /// e ri-sondava; il ramo **WebSocket** no — un solo `connect`, e l'errore fuori. Risultato:
    /// dopo un riavvio del dev-server sull'altra famiglia l'HMR moriva **in silenzio**, l'anteprima
    /// restava immobile e l'utente non aveva modo di capire perché le sue modifiche non comparivano.
    ///
    /// Qui la sequenza vera: la famiglia IPv4 finisce in cache perché risponde davvero, poi quel
    /// server sparisce e il dev-server «riparte» su `[::1]` sulla stessa porta. Senza il
    /// ritentativo, l'upgrade viene rifiutato e il canale non si riaggancia mai più.
    #[tokio::test]
    async fn dopo_un_riavvio_sull_altra_famiglia_l_hmr_si_riaggancia() {
        // 1) Un IPv4 vivo, che serve solo a far memorizzare QUELLA famiglia.
        let l4 = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let p = l4.local_addr().unwrap().port();
        let (stop, mut stop_rx) = tokio::sync::oneshot::channel::<()>();
        let t4 = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut stop_rx => break,
                    accettata = l4.accept() => {
                        let Ok((mut s, _)) = accettata else { break };
                        let mut b = [0u8; 1024];
                        let _ = s.read(&mut b).await;
                        let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok").await;
                    }
                }
            }
            drop(l4); // la porta deve essere libera PRIMA che l'IPv6 la prenda
        });

        let srv =
            PreviewServer::start(Origin::Upstream(format!("http://localhost:{p}")), String::new())
                .await
                .unwrap();
        assert_eq!(
            get(srv.port(), "/").await.0,
            200,
            "la sonda non ha memorizzato la famiglia IPv4: il test non proverebbe nulla"
        );

        // 2) L'IPv4 sparisce; il dev-server «riparte» su IPv6, stessa porta.
        let _ = stop.send(());
        let _ = t4.await;
        let Ok(l6) = TcpListener::bind(format!("[::1]:{p}")).await else {
            eprintln!("IPv6 loopback non disponibile qui → salto");
            return;
        };
        // ⚠️ In loop, e una task per connessione: `disambigua_loopback` si connette per SONDARE e
        // poi chiude. Con un solo `accept()` la sonda si mangerebbe l'unica connessione e
        // all'upgrade vero non risponderebbe più nessuno — il test fallirebbe per colpa propria.
        tokio::spawn(async move {
            loop {
                let Ok((mut s, _)) = l6.accept().await else { return };
                tokio::spawn(async move {
                    let mut b = [0u8; 2048];
                    let Ok(n) = s.read(&mut b).await else { return };
                    if n == 0 {
                        return; // era solo la sonda: si è connessa e ha chiuso
                    }
                    let _ = s
                        .write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\nHMR")
                        .await;
                    std::future::pending::<()>().await;
                });
            }
        });

        // 3) L'HMR chiede l'upgrade: la cache punta ancora a IPv4, che ora rifiuta.
        let mut c = TcpStream::connect(("127.0.0.1", srv.port())).await.unwrap();
        c.write_all(
            b"GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n",
        )
        .await
        .unwrap();

        let mut got = Vec::new();
        let mut chunk = [0u8; 512];
        loop {
            let n = tokio::time::timeout(std::time::Duration::from_secs(5), c.read(&mut chunk))
                .await
                .expect("timeout: l'upgrade non è mai arrivato — il relay non ha ritentato (#275)")
                .unwrap();
            assert!(n > 0, "il proxy ha chiuso invece di ritentare sull'altra famiglia (#275)");
            got.extend_from_slice(&chunk[..n]);
            let s = String::from_utf8_lossy(&got);
            if s.contains("101") && s.contains("HMR") {
                break;
            }
        }
    }

    /// La pagina d'errore **promette** all'utente che si ricaricherà da sola appena il progetto
    /// risponde. Prima era HTML statico: nessuno script, nessun `location.reload()` in tutto il
    /// repo, e nemmeno un pulsante «Ricarica» nella toolbar — la promessa era falsa e la pagina
    /// restava lì per sempre (#275). Questo test lega il testo al codice che lo mantiene.
    #[tokio::test]
    async fn la_pagina_derrore_mantiene_la_promessa_di_ricaricarsi_da_sola() {
        let r = error_page("http://127.0.0.1:1 — connessione rifiutata");
        assert_eq!(r.status(), StatusCode::BAD_GATEWAY);
        let body = r.into_body().collect().await.unwrap().to_bytes();
        let html = String::from_utf8_lossy(&body);

        assert!(
            html.contains("questa pagina si ricarica"),
            "il testo non promette più il reload: allora togliere anche lo script"
        );
        assert!(
            html.contains("location.reload()"),
            "il testo promette il reload ma nessuno lo fa: è di nuovo la bugia di #275"
        );
        assert!(
            html.contains("no-store"),
            "senza no-store la webview può servire la sua copia in cache e il reload non scatta mai"
        );
        // Il messaggio grezzo resta visibile, ed escapato.
        assert!(html.contains("connessione rifiutata"));
    }

    /// COLLAUDO DAL VIVO contro un dev-server **vite reale** (gated da env, come il test Groq).
    /// Uso: `npx vite --port 5199` in un progetto, poi
    /// `REASONANCE_TEST_VITE_URL=http://localhost:5199 cargo test -p preview-server -- --nocapture`
    ///
    /// Prova ciò che i finti non possono provare: che un'app **React/Vite** passi davvero dal nostro
    /// proxy — HTML col bridge, moduli ES serviti, e **HMR (WebSocket) che si aggancia**.
    #[tokio::test]
    async fn collaudo_dal_vivo_vite() {
        let Ok(upstream) = std::env::var("REASONANCE_TEST_VITE_URL") else {
            eprintln!("REASONANCE_TEST_VITE_URL non impostata → salto il collaudo dal vivo");
            return;
        };
        let s = PreviewServer::start(Origin::Upstream(upstream.clone()), "BRIDGE_JS".into())
            .await
            .unwrap();
        let port = s.port();

        // 1) L'HTML dell'app arriva DAL NOSTRO SERVER, col bridge dentro.
        let (code, body) = get(port, "/").await;
        assert_eq!(code, 200, "vite non risponde attraverso il proxy");
        assert!(body.contains("BRIDGE_JS"), "il bridge non è stato iniettato");
        assert!(body.contains("/src/main.tsx"), "non è l'index di vite");
        // vite inietta il suo client HMR nell'HTML: se c'è, siamo davvero passati da vite.
        assert!(body.contains("/@vite/client"), "manca il client HMR di vite");
        eprintln!("✓ HTML di vite proxato + bridge iniettato");

        // 2) I MODULI: il browser chiede /src/main.tsx e vite lo transpila in JS. Deve passare.
        let (code, js) = get(port, "/src/main.tsx").await;
        assert_eq!(code, 200, "il modulo non passa dal proxy");
        assert!(
            !js.contains("interface ") && (js.contains("import") || js.contains("createRoot")),
            "vite non ha transpilato: sarebbe TSX crudo (pagina bianca)"
        );
        eprintln!("✓ moduli transpilati serviti attraverso il proxy");

        // 3) HMR: l'upgrade WebSocket deve attraversare il proxy (altrimenti niente hot-reload).
        let mut c = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        c.write_all(
            b"GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
              Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
              Sec-WebSocket-Protocol: vite-hmr\r\n\r\n",
        )
        .await
        .unwrap();
        let mut buf = [0u8; 1024];
        let n = tokio::time::timeout(std::time::Duration::from_secs(5), c.read(&mut buf))
            .await
            .expect("timeout sull'upgrade HMR")
            .unwrap();
        let head = String::from_utf8_lossy(&buf[..n]);
        assert!(
            head.starts_with("HTTP/1.1 101"),
            "l'HMR non ha fatto l'upgrade attraverso il proxy: {}",
            head.lines().next().unwrap_or("")
        );
        eprintln!("✓ HMR (WebSocket) agganciato attraverso il proxy → hot-reload vivo");
    }

    #[tokio::test]
    async fn upstream_non_valido_rifiutato_all_avvio() {
        assert!(
            PreviewServer::start(Origin::Upstream("non-un-url".into()), String::new())
                .await
                .is_err()
        );
    }

}
