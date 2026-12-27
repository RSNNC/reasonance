//! Sessioni del trasporto API-diretta: cronologia in-memory + un giro di turno
//! HTTP/SSE per volta, IDENTICO per tutti i provider (le differenze di protocollo
//! vivono in `providers::ProviderOps`). Le API sono stateless → ad ogni turno
//! rimandiamo l'intera cronologia nel formato del provider.
//!
//! Il frontend riceve i payload dello streaming come `AgentLine::Stdout` (stesso
//! canale del trasporto CLI) e li normalizza col parser del provider. Gli errori
//! di trasporto diventano righe sintetiche in formato evento-`error`: una forma
//! sola, che ogni parser capisce.

use crate::parola;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use futures_util::StreamExt;
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::State;

use super::key::ProviderModel;
use crate::media::{DocumentAttachment, ImageAttachment};
use super::providers::{ops, ProviderOps, StreamRequest};
use super::sse::{
	control_context_window, control_done, control_status, control_tool_result, synthetic_error,
	SseLineSplitter,
};
use super::ProviderKind;
use crate::agent::AgentLine;
use crate::agent_tools;

/// Numero massimo di passi (turni del modello) in un singolo giro agentico: se il
/// modello continua a chiamare tool oltre questo, il loop si ferma con un avviso
/// invece di ciclare all'infinito.
const MAX_AGENT_STEPS: usize = 40;

/// Callback righe → frontend (nei comandi wrappa il `Channel`; nei test un canale mpsc).
type OnLine = Arc<dyn Fn(AgentLine) + Send + Sync>;

pub(crate) struct ApiSession {
	kind: ProviderKind,
	history: Vec<Value>,
	model: ProviderModel,
	on_line: OnLine,
	/// Cartella di progetto della chat: base confinata dei tool agentici (Fetta B).
	/// `None` = nessuna cartella (chat puramente conversazionale, nessun tool eseguibile).
	cwd: Option<String>,
	/// Turno in corso (abortabile da `api_agent_stop`); None = in quiete.
	turn: Option<tokio::task::AbortHandle>,
}

type SessionMap = Arc<Mutex<HashMap<String, ApiSession>>>;

/// Un turno della trascrizione re-iniettata alla ripresa (#195): ruolo + testo visibile.
/// Il frontend appiattisce la sua trascrizione UI a questi turni testo↔testo; qui li
/// convertiamo nel formato-cronologia del provider (`user_message`/`assistant_message`).
#[derive(serde::Deserialize)]
pub struct HistoryEntry {
	pub role: String,
	pub text: String,
}

/// Stato del trasporto API: sessioni + client HTTP riusato + cache modelli e base
/// URL per-provider (override nei test).
pub struct ApiTransportState {
	sessions: SessionMap,
	pub(crate) http: reqwest::Client,
	pub(crate) models: Mutex<HashMap<ProviderKind, Vec<ProviderModel>>>,
	pub(crate) base_urls: Mutex<HashMap<ProviderKind, String>>,
}

impl Default for ApiTransportState {
	fn default() -> Self {
		Self {
			sessions: SessionMap::default(),
			// Niente timeout totale: i turni in streaming possono durare minuti.
			http: reqwest::Client::builder()
				.connect_timeout(std::time::Duration::from_secs(20))
				.build()
				.expect("client reqwest"),
			models: Mutex::new(HashMap::new()),
			base_urls: Mutex::new(HashMap::new()),
		}
	}
}

impl ApiTransportState {
	pub(crate) fn base_url(&self, kind: ProviderKind) -> String {
		if let Some(b) = self.base_urls.lock().unwrap().get(&kind) {
			return b.clone();
		}
		// L'endpoint personalizzato vive nel keychain (accanto alla sua chiave):
		// caricalo pigramente e mettilo in cache. Vuoto = non configurato.
		if kind == ProviderKind::Custom {
			if let Ok(Some(base)) = super::key::custom_base_url() {
				self.base_urls.lock().unwrap().insert(kind, base.clone());
				return base;
			}
			return String::new();
		}
		kind.default_base_url().to_string()
	}
}

/// Risolve il modello richiesto contro la cache (`None`/sconosciuto → default del provider).
fn resolve_model(
	kind: ProviderKind,
	models: &[ProviderModel],
	requested: &Option<String>,
) -> Option<ProviderModel> {
	if let Some(id) = requested
		&& let Some(m) = models.iter().find(|m| &m.id == id)
	{
		return Some(m.clone());
	}
	ops(kind).default_model(models).cloned()
}

/// Registra una sessione (cronologia vuota) OPPURE si RICOLLEGA a una già viva.
///
/// Lo stato del trasporto è app-globale (`.manage`): sopravvive al rimontaggio della
/// webview quando l'utente cambia scheda. Se la sessione esiste ancora, tenerla —
/// con la sua cronologia RICCA (tool/thinking/reasoning) — e aggiornare solo il canale
/// di output, invece di azzerarla: così cambiare chat e tornare non perde il contesto.
/// Solo un vero riavvio dell'app svuota la mappa → lì la sessione è assente e si crea
/// da capo (poi `seed_history` la semina dalla trascrizione). #195
///
/// **Col modello cambiato (#350) la sessione si rifà da capo**, e `seed_history` la semina dalla
/// trascrizione come dopo un riavvio. La cronologia ricca contiene pezzi FIRMATI dal modello che li
/// ha scritti — il `thinking` con la `signature` di Anthropic, il `reasoning` cifrato di OpenAI, il
/// `thoughtSignature` di Gemini, il `reasoning_content` di Kimi — e niente garantisce che un altro
/// modello li accetti (un 400 a metà chat era il crash del luglio 2026, #102). Il testo visibile
/// invece lo legge qualunque modello: si perde il dettaglio degli strumenti dei turni passati, come
/// dopo un riavvio, non la conversazione.
pub(crate) fn start_session(
	state: &ApiTransportState,
	session_id: &str,
	kind: ProviderKind,
	model: ProviderModel,
	cwd: Option<String>,
	on_line: impl Fn(AgentLine) + Send + Sync + 'static,
) {
	let mut map = state.sessions.lock().unwrap();
	if let Some(existing) = map.get_mut(session_id) {
		if existing.model.id == model.id {
			existing.on_line = Arc::new(on_line);
			return;
		}
		if let Some(t) = existing.turn.take() {
			t.abort();
		}
	}
	map.insert(
		session_id.to_string(),
		ApiSession {
			kind,
			history: Vec::new(),
			model,
			on_line: Arc::new(on_line),
			cwd,
			turn: None,
		},
	);
}

/// Semina la cronologia di una sessione APPENA creata dalla trascrizione re-iniettata
/// (chat ripresa dopo un riavvio): converte i turni testo↔testo nel formato del
/// provider. No-op se la trascrizione è vuota, se la sessione non esiste, o se ha già
/// una cronologia (ricollegata: la memoria viva, più ricca, vince sulla trascrizione). #195
pub(crate) fn seed_history(
	state: &ApiTransportState,
	session_id: &str,
	history: &[HistoryEntry],
) {
	if history.is_empty() {
		return;
	}
	let mut map = state.sessions.lock().unwrap();
	let Some(s) = map.get_mut(session_id) else {
		return;
	};
	if !s.history.is_empty() {
		return;
	}
	let provider = ops(s.kind);
	for entry in history {
		let item = if entry.role == "assistant" {
			provider.assistant_message(&entry.text)
		} else {
			provider.user_message(&entry.text, &[])
		};
		s.history.push(item);
	}
}

/// Avvia UN giro (potenzialmente multi-step) per la sessione: appende il messaggio
/// utente alla cronologia e spawna il loop agentico. Ritorna errore solo pre-volo.
fn run_turn(
	state: &ApiTransportState,
	session_id: &str,
	user_text: String,
	images: Vec<ImageAttachment>,
	documents: Vec<DocumentAttachment>,
	api_key: String,
) -> Result<(), String> {
	let (kind, base_url, model, cwd, on_line) = {
		let mut map = state.sessions.lock().unwrap();
		let s = map
			.get_mut(session_id)
			.ok_or_else(|| parola!("rust_api_nessuna_sessione", session_id = session_id))?;
		if s.turn.as_ref().is_some_and(|t| !t.is_finished()) {
			return Err(parola!("rust_api_turno_in_corso"));
		}
		let provider = ops(s.kind);
		let mut msg = provider.user_message(&user_text, &images);
		if !documents.is_empty() {
			provider.attach_pdfs(&mut msg, &documents);
		}
		s.history.push(msg);
		(s.kind, state.base_url(s.kind), s.model.clone(), s.cwd.clone(), s.on_line.clone())
	};

	let http = state.http.clone();
	let sessions = state.sessions.clone();
	let sid = session_id.to_string();

	let handle = tokio::spawn(agentic_loop(AgenticLoop {
		kind,
		base_url,
		api_key,
		model,
		cwd,
		http,
		sessions,
		sid,
		on_line,
	}));

	if let Some(s) = state.sessions.lock().unwrap().get_mut(session_id) {
		s.turn = Some(handle.abort_handle());
	}
	Ok(())
}

/// Parametri del loop agentico, raggruppati (evita una firma con troppi argomenti).
struct AgenticLoop {
	kind: ProviderKind,
	base_url: String,
	api_key: String,
	model: ProviderModel,
	cwd: Option<String>,
	http: reqwest::Client,
	sessions: SessionMap,
	sid: String,
	on_line: OnLine,
}

/// Il loop agentico: a ogni passo manda la cronologia, ricostruisce il turno e — se
/// il modello ha chiamato dei tool — li esegue confinati alla cartella di progetto e
/// rilancia con i risultati. Si ferma al primo turno SENZA tool (fine naturale: il
/// parser ha già emesso `done` sullo `stop_reason` finale) o al raggiungimento del cap.
async fn agentic_loop(l: AgenticLoop) {
	let provider = ops(l.kind);
	let emit = |line: String| (l.on_line)(AgentLine::Stdout { line });
	// Tool sul filesystem (confinati alla cartella) + tool del browser (#249): un solo elenco al
	// modello, un solo registro. I browser tool si eseguono via il ponte verso l'iframe, non qui.
	let mut tool_specs = agent_tools::specs();
	tool_specs.extend(crate::pilot_bridge::specs());
	// #261 — dove lavora il modello e che cosa può usare: qui la richiesta la scrive Reasonance, ed è il canale più forte.
	// Gli strumenti (anche quelli dell'anteprima) ci sono solo con una cartella di progetto, e il testo lo sa.
	let istruzioni = crate::istruzioni::per_il_modello(&crate::istruzioni::Contesto {
		cartella: l.cwd.as_deref(),
		anteprima: l.cwd.is_some(),
		// nel canale API lo strumento delle chiavi non c'è (non passa dal server MCP per-chat): il testo non lo nomina
		chiavi: false,
	});

	// #61: comunica UNA volta la finestra di contesto del modello — l'indicatore la usa come
	// denominatore; per l'API non arriva dallo stream del provider (a differenza della CLI).
	if l.model.context_window > 0 {
		emit(control_context_window(l.model.context_window));
	}

	for _step in 0..MAX_AGENT_STEPS {
		// Cronologia corrente → richiesta del turno (con i tool se c'è una cartella).
		let history = match l.sessions.lock().unwrap().get(&l.sid) {
			Some(s) => s.history.clone(),
			None => return, // sessione chiusa nel frattempo
		};
		let mut request = provider.stream_request(&l.base_url, &l.api_key, &l.model, &history);
		provider.inject_system(&mut request.body, &istruzioni);
		if l.cwd.is_some() {
			provider.inject_tools(&mut request.body, &tool_specs);
		}

		// Un round HTTP/SSE: inoltra i payload e ricostruisci il messaggio assistant.
		let assistant = match stream_round(&l.http, provider, &request, &emit).await {
			RoundOutcome::Assistant(msg) => msg,
			RoundOutcome::Stop => return, // errore già emesso o turno senza contenuto
		};
		// Tool richiesti? No → fine naturale (il parser ha già emesso `done`).
		let calls = provider.extract_tool_calls(&assistant);
		// Il turno assistant entra nella cronologia (uno o più item, per provider).
		if let Some(s) = l.sessions.lock().unwrap().get_mut(&l.sid) {
			for item in provider.assistant_history_items(assistant) {
				s.history.push(item);
			}
		}
		if calls.is_empty() {
			return;
		}

		// Serve una cartella per eseguire: senza, chiudi il turno con un avviso.
		let Some(base_str) = l.cwd.as_ref() else {
			emit(control_status(
				"Il modello ha chiesto di usare un tool ma la chat non ha una cartella di progetto.",
			));
			emit(control_done("ok"));
			return;
		};
		let base = PathBuf::from(base_str);

		// Esegui i tool (confinati alla cartella, su thread bloccante) e raccogli gli esiti.
		let mut results: Vec<super::providers::ToolOutcome> = Vec::with_capacity(calls.len());
		for call in calls {
			let base = base.clone();
			let name = call.name.clone();
			let input = call.input.clone();
			let outcome = if crate::pilot_bridge::is_pilot_tool(&name) {
				// Tool del browser: giro asincrono verso l'iframe (emette evento, attende esito).
				crate::pilot_bridge::dispatch(&name, &input).await
			} else {
				// Tool sul filesystem: sincroni, su thread bloccante.
				tokio::task::spawn_blocking(move || agent_tools::dispatch(&base, &name, &input))
					.await
					.unwrap_or_else(|_| agent_tools::ToolResult {
						output: "Tool execution was interrupted".into(),
						is_error: true,
						image: None,
					})
			};
			emit(control_tool_result(&call.id, &outcome.output, outcome.is_error));
			results.push(super::providers::ToolOutcome {
				id: call.id,
				output: outcome.output,
				is_error: outcome.is_error,
				image: outcome.image,
			});
		}

		// I risultati tornano al modello nel formato del provider → prossimo passo.
		let msgs = provider.tool_result_messages(&results);
		if let Some(s) = l.sessions.lock().unwrap().get_mut(&l.sid) {
			for m in msgs {
				s.history.push(m);
			}
		}
	}

	// Cap raggiunto: l'ultimo turno si è chiuso con `tool_use` (nessun `done` dal
	// parser) ma non proseguiamo → chiudi comunque il turno lato UI.
	emit(control_status("Raggiunto il limite di passi agentici; mi fermo."));
	emit(control_done("ok"));
}

enum RoundOutcome {
	Assistant(Value),
	Stop,
}

/// Un round HTTP/SSE: POST, inoltra ogni payload `data:` al frontend e ricostruisce
/// il messaggio assistant. `Stop` se c'è stato un errore (già emesso al frontend) o
/// il turno non ha prodotto contenuto (es. rifiuto: parser ha già emesso error+done).
async fn stream_round(
	http: &reqwest::Client,
	provider: &'static dyn ProviderOps,
	request: &StreamRequest,
	emit: &impl Fn(String),
) -> RoundOutcome {
	let mut req = http.post(&request.url);
	for (name, value) in &request.headers {
		req = req.header(*name, value);
	}
	let resp = match req.json(&request.body).send().await {
		Ok(r) => r,
		Err(e) => {
			emit(synthetic_error(
				"network_error",
				&parola!("rust_api_provider_non_raggiungibile", e = e),
			));
			return RoundOutcome::Stop;
		}
	};
	if !resp.status().is_success() {
		let status = resp.status().as_u16();
		let body_text = resp.text().await.unwrap_or_default();
		emit(provider.http_error_line(status, &body_text));
		return RoundOutcome::Stop;
	}

	// Streaming: inoltra ogni payload `data:` e ricostruisci il turno per la cronologia.
	let mut splitter = SseLineSplitter::new();
	let mut sink = provider.new_sink();
	let mut stream = resp.bytes_stream();
	while let Some(chunk) = stream.next().await {
		match chunk {
			Ok(bytes) => {
				for data in splitter.push(&bytes) {
					sink.push(&data);
					emit(data);
				}
			}
			Err(e) => {
				emit(synthetic_error(
					"network_error",
					&parola!("rust_api_streaming_interrotto", e = e),
				));
				return RoundOutcome::Stop;
			}
		}
	}
	// Fine stream pulita: terminatore del provider se serve (Cerebras non manda [DONE]).
	if let Some(line) = provider.end_of_stream_line() {
		sink.push(line);
		emit(line.to_string());
	}

	match sink.finish() {
		Some(msg) => RoundOutcome::Assistant(msg),
		None => RoundOutcome::Stop,
	}
}

// ── Comandi Tauri (tutti guardati: solo la webview `main`) ──

/// I modelli del provider: dalla cache; se vuota (primo avvio) chiesti al volo al provider.
async fn modelli_del_provider(
	state: &ApiTransportState,
	kind: ProviderKind,
	api_key: &str,
) -> Result<Vec<ProviderModel>, String> {
	let cached = state.models.lock().unwrap().get(&kind).cloned().unwrap_or_default();
	if !cached.is_empty() {
		return Ok(cached);
	}
	let fresh = super::key::fetch_models(&state.http, kind, &state.base_url(kind), api_key).await?;
	state.models.lock().unwrap().insert(kind, fresh.clone());
	Ok(fresh)
}

#[tauri::command]
pub async fn api_agent_start(
	webview: tauri::Webview,
	provider: String,
	session_id: String,
	prompt: String,
	images: Vec<ImageAttachment>,
	documents: Vec<DocumentAttachment>,
	model: Option<String>,
	cwd: Option<String>,
	// Trascrizione precedente da re-iniettare quando si RIPRENDE una chat dopo un
	// riavvio (la memoria in-process è perduta): vuota per una chat nuova o per un
	// turno di una sessione già viva. #195
	history: Vec<HistoryEntry>,
	on_event: Channel<AgentLine>,
	state: State<'_, ApiTransportState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let kind = ProviderKind::parse(&provider)?;
	let api_key = super::key::keychain_read_key(kind)?.ok_or_else(|| parola!("rust_api_nessuna_chiave"))?;
	if kind == ProviderKind::Custom && state.base_url(kind).is_empty() {
		return Err(parola!("rust_api_endpoint_non_configurato"));
	}

	let models = modelli_del_provider(&state, kind, &api_key).await?;
	let resolved = resolve_model(kind, &models, &model).ok_or_else(|| parola!("rust_api_nessun_modello"))?;

	start_session(&state, &session_id, kind, resolved, cwd, move |line| {
		let _ = on_event.send(line);
	});
	// Ripresa dopo riavvio: semina la cronologia dalla trascrizione (no-op per una chat
	// nuova o per una sessione ricollegata, che tiene la sua memoria viva). #195
	seed_history(&state, &session_id, &history);
	run_turn(&state, &session_id, prompt, images, documents, api_key)
}

/// `async`: i comandi sincroni di Tauri girano sul thread principale, fuori dal runtime di Tokio, e il
/// `tokio::spawn` di `run_turn` lì va in panico («there is no reactor running»): il SECONDO messaggio di una chat
/// con chiave chiudeva l'app (12/12/2026, provando Lumo). Il primo passa da `api_agent_start`, che è già `async`.
#[tauri::command]
pub async fn api_agent_send(
	webview: tauri::Webview,
	session_id: String,
	text: String,
	images: Vec<ImageAttachment>,
	documents: Vec<DocumentAttachment>,
	state: State<'_, ApiTransportState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let kind = state
		.sessions
		.lock()
		.unwrap()
		.get(&session_id)
		.map(|s| s.kind)
		.ok_or_else(|| parola!("rust_api_nessuna_sessione", session_id = session_id))?;
	let api_key = super::key::keychain_read_key(kind)?.ok_or_else(|| parola!("rust_api_nessuna_chiave"))?;
	run_turn(&state, &session_id, text, images, documents, api_key)
}

#[tauri::command]
pub fn api_agent_stop(
	webview: tauri::Webview,
	session_id: String,
	state: State<'_, ApiTransportState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	// Aborta il turno in corso; la sessione (cronologia) resta e si può continuare.
	if let Some(s) = state.sessions.lock().unwrap().get_mut(&session_id)
		&& let Some(t) = s.turn.take()
	{
		t.abort();
	}
	Ok(())
}

#[cfg(test)]
mod tests {
	use super::*;

	fn model(id: &str) -> ProviderModel {
		ProviderModel {
			id: id.into(),
			display_name: id.into(),
			max_output_tokens: 64_000,
			adaptive: true,
			// I test di inoltro SSE non riguardano il contesto: 0 = ignoto → nessuna control-line
			// `context_window` a inizio turno (l'emissione ha un suo test dedicato qui sotto). #61
			context_window: 0,
		}
	}

	/// #61: con una finestra NOTA, a inizio turno arriva PRIMA la control-line `context_window`
	/// (poi lo stream del provider). Con finestra 0 non viene emessa (verificato dagli altri test).
	#[tokio::test]
	async fn finestra_di_contesto_emessa_a_inizio_turno_se_nota() {
		let events = [
			r#"{"type":"message_start","message":{"id":"m","usage":{"input_tokens":1,"output_tokens":1}}}"#,
			r#"{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}"#,
			r#"{"type":"message_stop"}"#,
		];
		let (base, _req) = one_shot_server(sse_response(&events)).await;
		let state = test_state(ProviderKind::Anthropic, base);
		let (tx, rx) = mpsc::unbounded_channel();
		let mut m = model("claude-opus-4-8");
		m.context_window = 1_000_000;
		start_session(&state, "s1", ProviderKind::Anthropic, m, None, move |l| {
			let _ = tx.send(l);
		});
		run_turn(&state, "s1", "ciao".into(), vec![], vec![], "sk-test".into()).unwrap();
		let lines = collect_lines(rx, 1).await;
		assert_eq!(lines[0], r#"{"__reasonance":"context_window","contextWindow":1000000}"#);
	}

	#[test]
	fn resolve_model_richiesto_default_e_sconosciuto() {
		let models = vec![model("claude-fable-5"), model("claude-opus-4-8")];
		let k = ProviderKind::Anthropic;
		// Richiesto e presente → quello.
		let m = resolve_model(k, &models, &Some("claude-fable-5".into())).unwrap();
		assert_eq!(m.id, "claude-fable-5");
		// None → il default del provider (Anthropic: primo Opus).
		assert_eq!(resolve_model(k, &models, &None).unwrap().id, "claude-opus-4-8");
		// Sconosciuto → fallback al default, non errore (la chat parte comunque).
		assert_eq!(resolve_model(k, &models, &Some("boh".into())).unwrap().id, "claude-opus-4-8");
		// Lista vuota → None.
		assert!(resolve_model(k, &[], &None).is_none());
	}

	#[test]
	fn http_error_line_anthropic_riusa_il_json_api_o_mappa_lo_status() {
		let provider = ops(ProviderKind::Anthropic);
		// Corpo = errore API standard → tipo e messaggio veri passano.
		let api = r#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#;
		let v: Value = serde_json::from_str(&provider.http_error_line(401, api)).unwrap();
		assert_eq!(v["error"]["type"], "authentication_error");
		assert_eq!(v["error"]["message"], "invalid x-api-key");

		// Corpo non-JSON → messaggio amichevole per status.
		let v: Value = serde_json::from_str(&provider.http_error_line(401, "<html>")).unwrap();
		assert_eq!(v["error"]["type"], "authentication_error");
		let v: Value = serde_json::from_str(&provider.http_error_line(529, "")).unwrap();
		assert_eq!(v["error"]["type"], "api_error");
	}

	#[tokio::test]
	async fn run_turn_su_sessione_inesistente_ritorna_errore() {
		let state = ApiTransportState::default();
		let err = run_turn(&state, "manca", "ciao".into(), vec![], vec![], "sk-test".into()).unwrap_err();
		assert!(err.contains("nessuna sessione API attiva"), "{err}");
	}

	// ── #350: cambiare modello nella stessa sessione ──

	fn model_of(state: &ApiTransportState, sid: &str) -> String {
		state.sessions.lock().unwrap().get(sid).unwrap().model.id.clone()
	}

	#[test]
	fn stesso_modello_ricollega_la_sessione_con_la_sua_cronologia_ricca() {
		let state = ApiTransportState::default();
		start_session(&state, "s1", ProviderKind::Anthropic, model("claude-opus-4-8"), None, |_| {});
		// la cronologia viva, con un blocco firmato
		state.sessions.lock().unwrap().get_mut("s1").unwrap().history.push(serde_json::json!({
			"role": "assistant",
			"content": [{ "type": "thinking", "thinking": "…", "signature": "SIG" }, { "type": "text", "text": "ok" }]
		}));
		start_session(&state, "s1", ProviderKind::Anthropic, model("claude-opus-4-8"), None, |_| {});
		seed_history(&state, "s1", &[entry("user", "ricorda 17"), entry("assistant", "ok")]);
		assert_eq!(history_of(&state, "s1").len(), 1, "ricollegata: la memoria viva vince");
		assert_eq!(history_of(&state, "s1")[0]["content"][0]["signature"], "SIG");
	}

	#[test]
	fn modello_cambiato_rifa_la_sessione_e_la_semina_dalla_trascrizione() {
		let state = ApiTransportState::default();
		start_session(&state, "s1", ProviderKind::Anthropic, model("claude-opus-4-8"), None, |_| {});
		state.sessions.lock().unwrap().get_mut("s1").unwrap().history.push(serde_json::json!({
			"role": "assistant",
			"content": [{ "type": "thinking", "thinking": "…", "signature": "SIG" }, { "type": "text", "text": "ok, 17" }]
		}));
		start_session(&state, "s1", ProviderKind::Anthropic, model("claude-fable-5"), None, |_| {});
		assert_eq!(model_of(&state, "s1"), "claude-fable-5");
		assert!(history_of(&state, "s1").is_empty(), "niente pezzi firmati dal modello di prima");
		seed_history(&state, "s1", &[entry("user", "ricorda 17"), entry("assistant", "ok, 17")]);
		let h = history_of(&state, "s1");
		assert_eq!(h.len(), 2, "la conversazione c'è, come testo");
		assert_eq!(h[1]["content"][0]["type"], "text");
		assert_eq!(h[1]["content"][0]["text"], "ok, 17");
	}

	// ── #195: re-inject della cronologia alla ripresa ──

	fn entry(role: &str, text: &str) -> HistoryEntry {
		HistoryEntry { role: role.into(), text: text.into() }
	}

	fn history_of(state: &ApiTransportState, sid: &str) -> Vec<Value> {
		state.sessions.lock().unwrap().get(sid).unwrap().history.clone()
	}

	#[test]
	fn seed_history_semina_i_turni_nel_formato_del_provider() {
		let state = ApiTransportState::default();
		start_session(&state, "s1", ProviderKind::Anthropic, model("claude-opus-4-8"), None, |_| {});
		seed_history(&state, "s1", &[entry("user", "ricorda 17"), entry("assistant", "ok, 17")]);

		let h = history_of(&state, "s1");
		assert_eq!(h.len(), 2, "user + assistant seminati");
		assert_eq!(h[0]["role"], "user");
		assert_eq!(h[0]["content"][0]["text"], "ricorda 17");
		assert_eq!(h[1]["role"], "assistant");
		assert_eq!(h[1]["content"][0]["text"], "ok, 17");
	}

	#[test]
	fn seed_history_no_op_se_la_sessione_ha_gia_una_cronologia() {
		let state = ApiTransportState::default();
		start_session(&state, "s1", ProviderKind::Anthropic, model("claude-opus-4-8"), None, |_| {});
		// Cronologia viva già presente (sessione ricollegata): la trascrizione NON deve sovrascriverla.
		state.sessions.lock().unwrap().get_mut("s1").unwrap().history.push(
			serde_json::json!({ "role": "user", "content": [{ "type": "text", "text": "vivo" }] }),
		);
		seed_history(&state, "s1", &[entry("user", "trascrizione")]);

		let h = history_of(&state, "s1");
		assert_eq!(h.len(), 1, "la memoria viva vince sulla trascrizione");
		assert_eq!(h[0]["content"][0]["text"], "vivo");
	}

	#[test]
	fn start_session_si_ricollega_senza_azzerare_la_cronologia() {
		let state = ApiTransportState::default();
		start_session(&state, "s1", ProviderKind::Anthropic, model("claude-opus-4-8"), None, |_| {});
		state.sessions.lock().unwrap().get_mut("s1").unwrap().history.push(
			serde_json::json!({ "role": "user", "content": [{ "type": "text", "text": "primo turno" }] }),
		);
		// Rimontaggio della webview (cambio scheda): stesso id → ricollega, NON azzera.
		start_session(&state, "s1", ProviderKind::Anthropic, model("claude-opus-4-8"), None, |_| {});

		let h = history_of(&state, "s1");
		assert_eq!(h.len(), 1, "la cronologia ricca sopravvive al rimontaggio");
		assert_eq!(h[0]["content"][0]["text"], "primo turno");
	}

	#[test]
	fn assistant_message_ha_la_forma_giusta_per_ogni_provider() {
		// Anthropic: blocchi content con type text.
		let a = ops(ProviderKind::Anthropic).assistant_message("x");
		assert_eq!(a["role"], "assistant");
		assert_eq!(a["content"][0]["type"], "text");
		assert_eq!(a["content"][0]["text"], "x");
		// Google: role model, parts con text.
		let g = ops(ProviderKind::Google).assistant_message("x");
		assert_eq!(g["role"], "model");
		assert_eq!(g["parts"][0]["text"], "x");
		// OpenAI (Responses): item message con output_text.
		let o = ops(ProviderKind::OpenAi).assistant_message("x");
		assert_eq!(o["type"], "message");
		assert_eq!(o["content"][0]["type"], "output_text");
		// Compatibili (Groq & co.): Chat Completions, content stringa.
		let c = ops(ProviderKind::Groq).assistant_message("x");
		assert_eq!(c["role"], "assistant");
		assert_eq!(c["content"], "x");
	}

	// ── Integrazione col giro HTTP/SSE completo, su un server finto locale ──

	use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
	use tokio::sync::mpsc;

	/// Server HTTP monouso: accetta UNA connessione, legge la richiesta (fino a fine
	/// header + body content-length) e risponde con `response`. Ritorna (base_url,
	/// receiver della richiesta grezza).
	async fn one_shot_server(response: String) -> (String, tokio::sync::oneshot::Receiver<String>) {
		let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
		let addr = listener.local_addr().unwrap();
		let (tx, rx) = tokio::sync::oneshot::channel();
		tokio::spawn(async move {
			let (mut sock, _) = listener.accept().await.unwrap();
			let mut buf = Vec::new();
			let mut tmp = [0u8; 4096];
			let request = loop {
				let n = sock.read(&mut tmp).await.unwrap();
				buf.extend_from_slice(&tmp[..n]);
				let text = String::from_utf8_lossy(&buf);
				if let Some(header_end) = text.find("\r\n\r\n") {
					let cl = text
						.lines()
						.find_map(|l| {
							l.to_lowercase()
								.strip_prefix("content-length:")
								.map(|v| v.trim().parse::<usize>().unwrap_or(0))
						})
						.unwrap_or(0);
					if buf.len() >= header_end + 4 + cl {
						break String::from_utf8_lossy(&buf).to_string();
					}
				}
			};
			sock.write_all(response.as_bytes()).await.unwrap();
			sock.shutdown().await.ok();
			let _ = tx.send(request);
		});
		(format!("http://{addr}"), rx)
	}

	fn sse_response(events: &[&str]) -> String {
		let body: String = events.iter().map(|d| format!("data: {d}\n\n")).collect();
		format!(
			"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{body}",
			body.len()
		)
	}

	fn test_state(kind: ProviderKind, base_url: String) -> ApiTransportState {
		let state = ApiTransportState::default();
		state.base_urls.lock().unwrap().insert(kind, base_url);
		state
	}

	async fn collect_lines(mut rx: mpsc::UnboundedReceiver<AgentLine>, n: usize) -> Vec<String> {
		let mut out = Vec::new();
		while out.len() < n {
			let line = tokio::time::timeout(std::time::Duration::from_secs(10), rx.recv())
				.await
				.expect("timeout in attesa delle righe")
				.expect("canale chiuso");
			if let AgentLine::Stdout { line } = line {
				out.push(line);
			}
		}
		out
	}

	#[tokio::test]
	async fn giro_completo_anthropic_inoltra_sse_e_aggiorna_la_cronologia() {
		let events = [
			r#"{"type":"message_start","message":{"id":"m1","usage":{"input_tokens":3,"output_tokens":1}}}"#,
			r#"{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}"#,
			r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Ciao!"}}"#,
			r#"{"type":"content_block_stop","index":0}"#,
			r#"{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":4}}"#,
			r#"{"type":"message_stop"}"#,
		];
		let (base, req_rx) = one_shot_server(sse_response(&events)).await;
		let state = test_state(ProviderKind::Anthropic, base);

		let (tx, rx) = mpsc::unbounded_channel();
		start_session(
			&state,
			"s1",
			ProviderKind::Anthropic,
			model("claude-opus-4-8"),
			None,
			move |l| {
				let _ = tx.send(l);
			},
		);
		run_turn(&state, "s1", "domanda".into(), vec![], vec![], "sk-test".into()).unwrap();

		// Tutti i payload SSE sono stati inoltrati, nell'ordine.
		let lines = collect_lines(rx, events.len()).await;
		assert_eq!(lines, events.to_vec());

		// La richiesta portava chiave, versione API e la cronologia col turno utente.
		let raw = req_rx.await.unwrap();
		assert!(raw.contains("x-api-key: sk-test"), "chiave nell'header:\n{raw}");
		assert!(raw.contains("anthropic-version:"), "header versione presente");
		assert!(raw.contains(r#""domanda""#), "il turno utente è nel body");
		assert!(raw.contains(r#""adaptive""#), "thinking adattivo sul modello capace");

		// A fine turno la cronologia ha user + assistant ("Ciao!") per il turno dopo.
		let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
		loop {
			let len = state.sessions.lock().unwrap().get("s1").unwrap().history.len();
			if len == 2 || std::time::Instant::now() > deadline {
				break;
			}
			tokio::time::sleep(std::time::Duration::from_millis(10)).await;
		}
		let map = state.sessions.lock().unwrap();
		let history = &map.get("s1").unwrap().history;
		assert_eq!(history.len(), 2, "user + assistant");
		assert_eq!(history[1]["role"], "assistant");
		assert_eq!(history[1]["content"][0]["text"], "Ciao!");
	}

	/// Server per N richieste sequenziali (una connessione ciascuna, `connection:
	/// close`): risponde con `responses[i]` e inoltra ogni richiesta grezza sul canale.
	async fn sequential_server(responses: Vec<String>) -> (String, mpsc::UnboundedReceiver<String>) {
		let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
		let addr = listener.local_addr().unwrap();
		let (tx, rx) = mpsc::unbounded_channel();
		tokio::spawn(async move {
			for response in responses {
				let Ok((mut sock, _)) = listener.accept().await else {
					return;
				};
				let mut buf = Vec::new();
				let mut tmp = [0u8; 4096];
				let request = loop {
					let n = sock.read(&mut tmp).await.unwrap();
					if n == 0 {
						break String::from_utf8_lossy(&buf).to_string();
					}
					buf.extend_from_slice(&tmp[..n]);
					let text = String::from_utf8_lossy(&buf);
					if let Some(header_end) = text.find("\r\n\r\n") {
						let cl = text
							.lines()
							.find_map(|l| {
								l.to_lowercase()
									.strip_prefix("content-length:")
									.map(|v| v.trim().parse::<usize>().unwrap_or(0))
							})
							.unwrap_or(0);
						if buf.len() >= header_end + 4 + cl {
							break String::from_utf8_lossy(&buf).to_string();
						}
					}
				};
				sock.write_all(response.as_bytes()).await.unwrap();
				sock.shutdown().await.ok();
				let _ = tx.send(request);
			}
		});
		(format!("http://{addr}"), rx)
	}

	#[tokio::test]
	async fn loop_agentico_esegue_il_tool_confinato_e_rilancia_col_risultato() {
		// Turno 1: il modello chiama write_file (stop_reason: tool_use → il loop continua).
		let turn1 = [
			r#"{"type":"message_start","message":{"id":"m1","usage":{"input_tokens":5,"output_tokens":1}}}"#,
			r#"{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"write_file"}}"#,
			r#"{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"path\":\"nota.txt\",\"content\":\"ciao dal tool\"}"}}"#,
			r#"{"type":"content_block_stop","index":0}"#,
			r#"{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":8}}"#,
			r#"{"type":"message_stop"}"#,
		];
		// Turno 2: visto il risultato, il modello conclude (end_turn).
		let turn2 = [
			r#"{"type":"message_start","message":{"id":"m2","usage":{"input_tokens":20,"output_tokens":1}}}"#,
			r#"{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}"#,
			r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Fatto."}}"#,
			r#"{"type":"content_block_stop","index":0}"#,
			r#"{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}"#,
			r#"{"type":"message_stop"}"#,
		];
		let (base, mut req_rx) =
			sequential_server(vec![sse_response(&turn1), sse_response(&turn2)]).await;
		let state = test_state(ProviderKind::Anthropic, base);

		// Cartella di progetto temporanea = base confinata dei tool.
		let dir = std::env::temp_dir().join(format!(
			"reasonance-loop-test-{}-{}",
			std::process::id(),
			"a"
		));
		let _ = std::fs::remove_dir_all(&dir);
		std::fs::create_dir_all(&dir).unwrap();

		let (tx, rx) = mpsc::unbounded_channel();
		start_session(
			&state,
			"s1",
			ProviderKind::Anthropic,
			model("claude-opus-4-8"),
			Some(dir.to_string_lossy().into_owned()),
			move |l| {
				let _ = tx.send(l);
			},
		);
		run_turn(&state, "s1", "scrivi nota.txt".into(), vec![], vec![], "sk-test".into()).unwrap();

		// 6 righe turno1 + 1 control tool_result + 6 righe turno2 = 13.
		let lines = collect_lines(rx, 13).await;
		// La riga di controllo col risultato del tool sta in mezzo, referenzia il tool_use.
		let ctrl = &lines[6];
		assert!(ctrl.contains(r#""__reasonance":"tool_result""#), "control line: {ctrl}");
		assert!(ctrl.contains(r#""toolUseId":"tu_1""#), "riferisce il tool_use: {ctrl}");
		assert!(ctrl.contains(r#""isError":false"#), "il write è riuscito: {ctrl}");

		// Il tool ha scritto DAVVERO il file, dentro la cartella di progetto.
		assert_eq!(std::fs::read_to_string(dir.join("nota.txt")).unwrap(), "ciao dal tool");

		// La 1ª richiesta portava i tool nel body; la 2ª riportava il risultato al modello.
		let req1 = req_rx.recv().await.unwrap();
		assert!(req1.contains(r#""tools""#), "tool iniettati nel body:\n{req1}");
		assert!(req1.contains("write_file"), "spec del tool nel body");
		let req2 = req_rx.recv().await.unwrap();
		assert!(req2.contains(r#""tool_use_id":"tu_1""#), "tool_result nel 2º turno:\n{req2}");
		assert!(req2.contains("ciao dal tool"), "output del tool rimandato al modello");

		// Cronologia finale: user, assistant(tool_use), user(tool_result), assistant(text).
		let map = state.sessions.lock().unwrap();
		let history = &map.get("s1").unwrap().history;
		assert_eq!(history.len(), 4, "user + assistant(tool) + user(result) + assistant");
		assert_eq!(history[1]["content"][0]["type"], "tool_use");
		assert_eq!(history[2]["content"][0]["type"], "tool_result");
		assert_eq!(history[3]["content"][0]["text"], "Fatto.");
		let _ = std::fs::remove_dir_all(&dir);
	}

	#[tokio::test]
	async fn loop_agentico_tool_senza_cartella_chiude_con_avviso_e_done() {
		// Il modello chiede un tool (stop_reason: tool_use, per cui il parser NON emette
		// `done`) ma la chat non ha cartella di progetto → non possiamo eseguire: il loop
		// deve chiudere il turno con un avviso + un `done` di controllo (niente UI appesa).
		let turn = [
			r#"{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_x","name":"bash"}}"#,
			r#"{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"command\":\"echo hi\"}"}}"#,
			r#"{"type":"content_block_stop","index":0}"#,
			r#"{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":2}}"#,
			r#"{"type":"message_stop"}"#,
		];
		let (base, _req) = sequential_server(vec![sse_response(&turn)]).await;
		let state = test_state(ProviderKind::Anthropic, base);

		let (tx, rx) = mpsc::unbounded_channel();
		// Nessuna cartella (cwd None): il modello chiede un tool ma non possiamo eseguirlo.
		start_session(&state, "s1", ProviderKind::Anthropic, model("claude-opus-4-8"), None, move |l| {
			let _ = tx.send(l);
		});
		run_turn(&state, "s1", "usa un tool".into(), vec![], vec![], "sk-test".into()).unwrap();

		// 5 righe del turno + status + done di controllo = 7.
		let lines = collect_lines(rx, 7).await;
		assert!(lines[5].contains(r#""__reasonance":"status""#), "avviso: {}", lines[5]);
		assert!(
			lines[6].contains(r#""__reasonance":"done""#),
			"done di controllo per chiudere il turno lato UI: {}",
			lines[6]
		);
	}

	#[tokio::test]
	async fn loop_agentico_groq_chat_completions_esegue_il_tool_e_rilancia() {
		// Stesso loop, protocollo Chat Completions: il tool_call arriva in `tool_calls`
		// (arguments = stringa JSON), il risultato torna come messaggio `role:"tool"`.
		// Turno 1: write_file via tool_calls, finish_reason tool_calls.
		let turn1 = [
			r#"{"choices":[{"index":0,"delta":{"role":"assistant","content":null,"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"write_file","arguments":"{\"path\":\"nota.txt\",\"content\":\"ciao groq\"}"}}]},"finish_reason":null}]}"#,
			r#"{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}"#,
		];
		// Turno 2: testo conclusivo, finish_reason stop.
		let turn2 = [
			r#"{"choices":[{"index":0,"delta":{"content":"Fatto."},"finish_reason":null}]}"#,
			r#"{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}"#,
		];
		let (base, mut req_rx) =
			sequential_server(vec![sse_response(&turn1), sse_response(&turn2)]).await;
		let state = test_state(ProviderKind::Groq, base);

		let dir = std::env::temp_dir().join(format!("reasonance-loop-groq-{}", std::process::id()));
		let _ = std::fs::remove_dir_all(&dir);
		std::fs::create_dir_all(&dir).unwrap();

		let (tx, rx) = mpsc::unbounded_channel();
		start_session(
			&state,
			"s1",
			ProviderKind::Groq,
			model("llama-3.3-70b-versatile"),
			Some(dir.to_string_lossy().into_owned()),
			move |l| {
				let _ = tx.send(l);
			},
		);
		run_turn(&state, "s1", "scrivi nota.txt".into(), vec![], vec![], "gsk_test".into()).unwrap();

		// turno1: 2 chunk + [DONE] iniettato = 3; control tool_result = 1; turno2: idem 3 → 7.
		let lines = collect_lines(rx, 7).await;
		let ctrl = lines.iter().find(|l| l.contains(r#""__reasonance":"tool_result""#)).unwrap();
		assert!(ctrl.contains(r#""toolUseId":"call_1""#), "riferisce il tool_call: {ctrl}");
		assert!(ctrl.contains(r#""isError":false"#));

		// File scritto DAVVERO, confinato alla cartella di progetto.
		let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
		loop {
			let len = state.sessions.lock().unwrap().get("s1").unwrap().history.len();
			if len == 4 || std::time::Instant::now() > deadline {
				break;
			}
			tokio::time::sleep(std::time::Duration::from_millis(10)).await;
		}
		assert_eq!(std::fs::read_to_string(dir.join("nota.txt")).unwrap(), "ciao groq");

		// 1ª richiesta: tool function-style nel body; 2ª: risultato come messaggio role:tool.
		let req1 = req_rx.recv().await.unwrap();
		assert!(req1.contains(r#""type":"function""#), "tool function-style:\n{req1}");
		assert!(req1.contains("write_file"));
		let req2 = req_rx.recv().await.unwrap();
		assert!(req2.contains(r#""role":"tool""#), "risultato come role:tool:\n{req2}");
		assert!(req2.contains(r#""tool_call_id":"call_1""#));
		assert!(req2.contains("ciao groq"));

		// Cronologia: user, assistant(tool_calls), tool(risultato), assistant(testo).
		let map = state.sessions.lock().unwrap();
		let history = &map.get("s1").unwrap().history;
		assert_eq!(history.len(), 4);
		assert_eq!(history[1]["tool_calls"][0]["function"]["name"], "write_file");
		assert_eq!(history[2]["role"], "tool");
		assert_eq!(history[3]["content"], "Fatto.");
		let _ = std::fs::remove_dir_all(&dir);
	}

	#[tokio::test]
	async fn loop_agentico_openai_responses_function_call_e_rilancia() {
		// Responses API: la chiamata è un item function_call nell'output; il risultato
		// torna come function_call_output; l'assistant è una LISTA di item nell'input.
		// Turno 1: function_call write_file (con un reasoning cifrato da replayare).
		let turn1 = [
			r#"{"type":"response.output_item.done","output_index":0,"item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"write_file","arguments":"{\"path\":\"nota.txt\",\"content\":\"ciao openai\"}"}}"#,
			r#"{"type":"response.completed","response":{"usage":{"input_tokens":10,"output_tokens":8},"output":[{"type":"reasoning","id":"rs_1","encrypted_content":"ENC1","summary":[]},{"type":"function_call","id":"fc_1","call_id":"call_1","name":"write_file","arguments":"{\"path\":\"nota.txt\",\"content\":\"ciao openai\"}"}]}}"#,
		];
		// Turno 2: solo testo conclusivo.
		let turn2 = [
			r#"{"type":"response.output_text.delta","item_id":"m","delta":"Fatto."}"#,
			r#"{"type":"response.completed","response":{"usage":{"input_tokens":20,"output_tokens":3},"output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Fatto."}]}]}}"#,
		];
		let (base, mut req_rx) =
			sequential_server(vec![sse_response(&turn1), sse_response(&turn2)]).await;
		let state = test_state(ProviderKind::OpenAi, base);

		let dir = std::env::temp_dir().join(format!("reasonance-loop-oa-{}", std::process::id()));
		let _ = std::fs::remove_dir_all(&dir);
		std::fs::create_dir_all(&dir).unwrap();

		let (tx, rx) = mpsc::unbounded_channel();
		start_session(
			&state,
			"s1",
			ProviderKind::OpenAi,
			model("gpt-5.5"),
			Some(dir.to_string_lossy().into_owned()),
			move |l| {
				let _ = tx.send(l);
			},
		);
		run_turn(&state, "s1", "scrivi nota.txt".into(), vec![], vec![], "sk-proj-test".into()).unwrap();

		// turno1: 2 righe; control tool_result: 1; turno2: 2 → 5.
		let lines = collect_lines(rx, 5).await;
		let ctrl = lines.iter().find(|l| l.contains(r#""__reasonance":"tool_result""#)).unwrap();
		assert!(ctrl.contains(r#""toolUseId":"call_1""#), "usa il call_id: {ctrl}");

		let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
		loop {
			let len = state.sessions.lock().unwrap().get("s1").unwrap().history.len();
			if len == 4 || std::time::Instant::now() > deadline {
				break;
			}
			tokio::time::sleep(std::time::Duration::from_millis(10)).await;
		}
		assert_eq!(std::fs::read_to_string(dir.join("nota.txt")).unwrap(), "ciao openai");

		// 1ª richiesta: tool flat + include reasoning cifrato.
		let req1 = req_rx.recv().await.unwrap();
		assert!(req1.contains(r#""type":"function""#), "tool flat nel body:\n{req1}");
		assert!(req1.contains("write_file"));
		assert!(req1.contains("reasoning.encrypted_content"), "include per il replay");
		// 2ª richiesta: l'input riporta reasoning + function_call + function_call_output.
		let req2 = req_rx.recv().await.unwrap();
		assert!(req2.contains("ENC1"), "reasoning cifrato replayato:\n{req2}");
		assert!(req2.contains(r#""type":"function_call_output""#));
		assert!(req2.contains(r#""call_id":"call_1""#));
		assert!(req2.contains("ciao openai"));

		// Cronologia (item dell'input): user, reasoning, function_call, function_call_output, message.
		let map = state.sessions.lock().unwrap();
		let history = &map.get("s1").unwrap().history;
		assert_eq!(history.len(), 5, "user + reasoning + function_call + output + message");
		assert_eq!(history[1]["type"], "reasoning");
		assert_eq!(history[2]["type"], "function_call");
		assert_eq!(history[3]["type"], "function_call_output");
		assert_eq!(history[4]["content"][0]["text"], "Fatto.");
		let _ = std::fs::remove_dir_all(&dir);
	}

	#[tokio::test]
	async fn loop_agentico_gemini_functioncall_replaya_il_thought_signature() {
		// Gemini: la chiamata è un part functionCall (args OGGETTO) col thoughtSignature,
		// che DEVE tornare intatto nel replay; il risultato è un functionResponse role:user.
		let turn1 = [
			r#"{"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"write_file","args":{"path":"nota.txt","content":"ciao gemini"}},"thoughtSignature":"SIG1"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":8}}"#,
		];
		let turn2 = [
			r#"{"candidates":[{"content":{"role":"model","parts":[{"text":"Fatto."}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":20,"candidatesTokenCount":3}}"#,
		];
		let (base, mut req_rx) =
			sequential_server(vec![sse_response(&turn1), sse_response(&turn2)]).await;
		let state = test_state(ProviderKind::Google, base);

		let dir = std::env::temp_dir().join(format!("reasonance-loop-gm-{}", std::process::id()));
		let _ = std::fs::remove_dir_all(&dir);
		std::fs::create_dir_all(&dir).unwrap();

		let (tx, rx) = mpsc::unbounded_channel();
		start_session(
			&state,
			"s1",
			ProviderKind::Google,
			model("gemini-3.5-flash"),
			Some(dir.to_string_lossy().into_owned()),
			move |l| {
				let _ = tx.send(l);
			},
		);
		run_turn(&state, "s1", "scrivi nota.txt".into(), vec![], vec![], "AQ.test".into()).unwrap();

		// turno1: 1 riga; control: 1; turno2: 1 → 3.
		let lines = collect_lines(rx, 3).await;
		assert!(lines.iter().any(|l| l.contains(r#""__reasonance":"tool_result""#)));
		assert!(lines.iter().any(|l| l.contains(r#""toolUseId":"write_file""#)));

		let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
		loop {
			let len = state.sessions.lock().unwrap().get("s1").unwrap().history.len();
			if len == 4 || std::time::Instant::now() > deadline {
				break;
			}
			tokio::time::sleep(std::time::Duration::from_millis(10)).await;
		}
		assert_eq!(std::fs::read_to_string(dir.join("nota.txt")).unwrap(), "ciao gemini");

		// 1ª richiesta: functionDeclarations.
		let req1 = req_rx.recv().await.unwrap();
		assert!(req1.contains("functionDeclarations"), "tool Gemini nel body:\n{req1}");
		assert!(req1.contains("write_file"));
		// 2ª richiesta: la functionCall replayata COL thoughtSignature + il functionResponse.
		let req2 = req_rx.recv().await.unwrap();
		assert!(req2.contains("SIG1"), "thoughtSignature rimandato intatto:\n{req2}");
		assert!(req2.contains("functionResponse"));
		assert!(req2.contains("ciao gemini"));

		// Cronologia: user, model(functionCall+sig), user(functionResponse), model(text).
		let map = state.sessions.lock().unwrap();
		let history = &map.get("s1").unwrap().history;
		assert_eq!(history.len(), 4);
		assert_eq!(history[1]["role"], "model");
		assert_eq!(history[1]["parts"][0]["thoughtSignature"], "SIG1");
		assert_eq!(history[2]["parts"][0]["functionResponse"]["name"], "write_file");
		assert_eq!(history[3]["parts"][0]["text"], "Fatto.");
		let _ = std::fs::remove_dir_all(&dir);
	}

	/// COLLAUDO DAL VIVO (Groq reale): gira SOLO con `REASONANCE_TEST_GROQ_KEY`
	/// nell'ambiente (in CI manca → il test esce subito). Esercita fetch_models e
	/// run_turn contro api.groq.com: lista modelli, turno streaming, memoria
	/// multi-turno via cronologia client-side, campo reasoning sul modello gpt-oss.
	#[tokio::test]
	async fn collaudo_dal_vivo_groq() {
		let Ok(key) = std::env::var("REASONANCE_TEST_GROQ_KEY") else {
			eprintln!("collaudo groq: saltato (nessuna chiave nell'ambiente)");
			return;
		};
		let kind = ProviderKind::Groq;
		let state = ApiTransportState::default();

		// 1) Lista modelli reale: validazione chiave + filtro non-chat + default.
		let models =
			super::super::key::fetch_models(&state.http, kind, kind.default_base_url(), &key)
				.await
				.expect("lista modelli con chiave valida");
		eprintln!("── modelli chat filtrati ({}):", models.len());
		for m in &models {
			eprintln!("   {}", m.id);
		}
		assert!(!models.is_empty());
		assert!(
			!models.iter().any(|m| {
				let id = m.id.to_lowercase();
				id.contains("whisper") || id.contains("tts") || id.contains("guard")
			}),
			"i non-chat devono sparire dal selettore"
		);
		let default = ops(kind).default_model(&models).expect("default").clone();
		eprintln!("── default automatico: {}", default.id);

		// 2) Turno streaming reale + 3) memoria multi-turno (cronologia nostra).
		let (tx, mut rx) = mpsc::unbounded_channel();
		start_session(&state, "live1", kind, default.clone(), None, move |l| {
			let _ = tx.send(l);
		});
		async fn collect_turn(rx: &mut mpsc::UnboundedReceiver<AgentLine>) -> Vec<String> {
			let mut lines: Vec<String> = Vec::new();
			loop {
				let l = tokio::time::timeout(std::time::Duration::from_secs(60), rx.recv())
					.await
					.expect("timeout turno live")
					.expect("canale chiuso");
				if let AgentLine::Stdout { line } = l {
					let done = line.trim() == "[DONE]";
					lines.push(line);
					if done {
						break;
					}
				}
			}
			// Drena l'eventuale [DONE] sintetico che segue quello vero (il parser
			// dell'app lo ignora; qui va tolto dal canale prima del turno dopo).
			tokio::time::sleep(std::time::Duration::from_millis(200)).await;
			while let Ok(l) = rx.try_recv() {
				if let AgentLine::Stdout { line } = l {
					lines.push(line);
				}
			}
			lines
		}

		run_turn(&state, "live1", "Ricorda il numero 17. Rispondi solo: OK".into(), vec![], vec![], key.clone())
			.unwrap();
		let lines1 = collect_turn(&mut rx).await;
		eprintln!("── turno 1: {} righe; prima: {}", lines1.len(), &lines1[0]);
		let has_usage = lines1.iter().any(|l| l.contains("\"prompt_tokens\""));
		let has_xgroq = lines1.iter().any(|l| l.contains("x_groq"));
		eprintln!("── usage standard: {has_usage}; x_groq presente: {has_xgroq}");
		assert!(has_usage, "include_usage confermato: usage nel chunk finale");

		// Aspetta che la cronologia registri user+assistant prima del turno 2.
		let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
		while state.sessions.lock().unwrap().get("live1").unwrap().history.len() < 2
			&& std::time::Instant::now() < deadline
		{
			tokio::time::sleep(std::time::Duration::from_millis(20)).await;
		}

		run_turn(
			&state,
			"live1",
			"Che numero ti avevo chiesto di ricordare? Rispondi solo col numero.".into(),
			vec![], vec![],
			key.clone(),
		)
		.unwrap();
		let lines2 = collect_turn(&mut rx).await;
		let full2: String = lines2.join("\n");
		assert!(
			full2.contains("17"),
			"la memoria multi-turno passa dalla NOSTRA cronologia: {full2}"
		);
		eprintln!("── turno 2: memoria confermata (17 presente nella risposta)");

		// 4) Modello reasoning (gpt-oss): osserva il campo del ragionamento dal vivo.
		if let Some(oss) = models.iter().find(|m| m.id.contains("gpt-oss-120b")) {
			let (tx2, mut rx2) = mpsc::unbounded_channel();
			start_session(&state, "live2", kind, oss.clone(), None, move |l| {
				let _ = tx2.send(l);
			});
			run_turn(
				&state,
				"live2",
				"Quanto fa 12*13? Rispondi solo col numero.".into(),
				vec![], vec![],
				key.clone(),
			)
			.unwrap();
			let lines3 = collect_turn(&mut rx2).await;
			let joined = lines3.join("\n");
			eprintln!(
				"── gpt-oss: reasoning={} reasoning_content={} think_tag={} righe={}",
				joined.contains("\"reasoning\""),
				joined.contains("\"reasoning_content\""),
				joined.contains("<think>"),
				lines3.len()
			);
			assert!(joined.contains("156"), "12*13 dal modello reasoning: {joined}");
		} else {
			eprintln!("── gpt-oss-120b non in lista: passo reasoning saltato");
		}
	}

	/// COLLAUDO DAL VIVO del LOOP AGENTICO (Groq reale): gira SOLO con
	/// `REASONANCE_TEST_GROQ_KEY`. Fa girare il loop `tool_use → esegui → tool_result`
	/// contro api.groq.com con una cartella di progetto vera: chiede al modello di
	/// creare un file usando i tool e verifica che il file venga SCRITTO DAVVERO,
	/// confinato nella cartella. È la prova end-to-end che Fetta B funziona dal vivo.
	#[tokio::test]
	async fn collaudo_agentico_dal_vivo_groq() {
		let Ok(key) = std::env::var("REASONANCE_TEST_GROQ_KEY") else {
			eprintln!("collaudo agentico groq: saltato (nessuna chiave nell'ambiente)");
			return;
		};
		let kind = ProviderKind::Groq;
		let state = ApiTransportState::default();

		let models =
			super::super::key::fetch_models(&state.http, kind, kind.default_base_url(), &key)
				.await
				.expect("lista modelli con chiave valida");
		// Un modello che supporta i tool su Groq (le famiglie llama li fanno).
		let model = models
			.iter()
			.find(|m| m.id.contains("llama-3.3-70b"))
			.or_else(|| models.iter().find(|m| m.id.contains("llama")))
			.unwrap_or(&models[0])
			.clone();
		eprintln!("── modello agentico: {}", model.id);

		// Cartella di progetto reale (temporanea) = base confinata dei tool.
		let dir = std::env::temp_dir().join(format!(
			"reasonance-live-agentico-{}-{}",
			std::process::id(),
			model.id.replace('/', "_")
		));
		let _ = std::fs::remove_dir_all(&dir);
		std::fs::create_dir_all(&dir).unwrap();

		let lines = std::sync::Arc::new(Mutex::new(Vec::<String>::new()));
		let sink = lines.clone();
		start_session(
			&state,
			"live-ag",
			kind,
			model,
			Some(dir.to_string_lossy().into_owned()),
			move |l| {
				if let AgentLine::Stdout { line } = l {
					sink.lock().unwrap().push(line);
				}
			},
		);

		run_turn(
			&state,
			"live-ag",
			"Usando gli strumenti a disposizione, crea nella cartella corrente un file \
			 chiamato saluto.txt che contenga esattamente la parola CIAO. Poi rispondi solo: fatto."
				.into(),
			vec![], vec![],
			key.clone(),
		)
		.unwrap();

		// Aspetta che il loop agentico finisca (il task del turno diventa is_finished).
		let deadline = std::time::Instant::now() + std::time::Duration::from_secs(90);
		loop {
			let finished = state
				.sessions
				.lock()
				.unwrap()
				.get("live-ag")
				.and_then(|s| s.turn.as_ref().map(|t| t.is_finished()))
				.unwrap_or(true);
			if finished || std::time::Instant::now() > deadline {
				break;
			}
			tokio::time::sleep(std::time::Duration::from_millis(200)).await;
		}

		let joined = lines.lock().unwrap().join("\n");
		let tool_ran = joined.contains(r#""__reasonance":"tool_result""#);
		eprintln!("── un tool è stato eseguito: {tool_ran}");
		eprintln!("── righe totali dal loop: {}", lines.lock().unwrap().len());

		// La prova forte: il file esiste DAVVERO nella cartella di progetto.
		let path = dir.join("saluto.txt");
		let content = std::fs::read_to_string(&path);
		match &content {
			Ok(c) => eprintln!("── saluto.txt creato dal modello, contenuto: {:?}", c),
			Err(e) => eprintln!("── saluto.txt NON creato: {e}\n--- righe:\n{joined}"),
		}
		assert!(tool_ran, "il modello doveva eseguire almeno un tool");
		assert!(
			content.expect("saluto.txt deve esistere").contains("CIAO"),
			"il file creato dal modello deve contenere CIAO"
		);
		let _ = std::fs::remove_dir_all(&dir);
	}

	/// COLLAUDO LIVE MULTI-ROUND (Groq reale, `REASONANCE_TEST_GROQ_KEY`): un compito a
	/// CATENA DI DIPENDENZE che il modello NON può risolvere in un colpo — deve leggere
	/// un numero da un file (che non può indovinare), scriverne uno derivato, e usare
	/// bash — costringendo il loop a iterare più volte. Stampa la sequenza reale dei
	/// round dalla cronologia e verifica l'artefatto finale.
	#[tokio::test]
	async fn collaudo_agentico_multiround_dal_vivo_groq() {
		let Ok(key) = std::env::var("REASONANCE_TEST_GROQ_KEY") else {
			eprintln!("collaudo multiround groq: saltato (nessuna chiave nell'ambiente)");
			return;
		};
		let kind = ProviderKind::Groq;
		let state = ApiTransportState::default();
		let models =
			super::super::key::fetch_models(&state.http, kind, kind.default_base_url(), &key)
				.await
				.expect("lista modelli");
		// gpt-oss-120b è molto più affidabile di llama-3.3 nel tool-calling multi-step
		// su Groq (llama-3.3 impasta nome+argomenti → Groq risponde `tool_use_failed`).
		let model = models
			.iter()
			.find(|m| m.id.contains("gpt-oss-120b"))
			.or_else(|| models.iter().find(|m| m.id.contains("llama-3.3-70b")))
			.or_else(|| models.iter().find(|m| m.id.contains("llama")))
			.unwrap_or(&models[0])
			.clone();
		eprintln!("── modello: {}", model.id);

		// Cartella con un seme che il modello NON può conoscere senza leggerlo.
		let dir = std::env::temp_dir().join(format!("reasonance-live-multi-{}", std::process::id()));
		let _ = std::fs::remove_dir_all(&dir);
		std::fs::create_dir_all(&dir).unwrap();
		std::fs::write(dir.join("seed.txt"), "128").unwrap();

		let lines = std::sync::Arc::new(Mutex::new(Vec::<String>::new()));
		let sink = lines.clone();
		start_session(&state, "multi", kind, model, Some(dir.to_string_lossy().into_owned()), move |l| {
			if let AgentLine::Stdout { line } = l {
				sink.lock().unwrap().push(line);
			}
		});

		// Catena a dipendenze reali dove È BASH a fare i conti (deterministici): il
		// modello deve solo orchestrare gli strumenti nell'ordine giusto, non calcolare.
		run_turn(
			&state,
			"multi",
			"Nella cartella di progetto c'è un file seed.txt con un numero. Fai questi passi \
			 IN ORDINE, uno strumento alla volta, aspettando il risultato di ognuno: \
			 1) leggi seed.txt; \
			 2) usa bash per calcolare (quel numero + 17) e salvare SOLO il risultato in a.txt; \
			 3) usa bash per calcolare (il numero in a.txt moltiplicato per 2) e salvarlo in b.txt; \
			 4) leggi b.txt e dimmi il valore che contiene."
				.into(),
			vec![], vec![],
			key.clone(),
		)
		.unwrap();

		// Aspetta la fine del loop (multi-round → deadline generosa).
		let deadline = std::time::Instant::now() + std::time::Duration::from_secs(120);
		loop {
			let finished = state
				.sessions
				.lock()
				.unwrap()
				.get("multi")
				.and_then(|s| s.turn.as_ref().map(|t| t.is_finished()))
				.unwrap_or(true);
			if finished || std::time::Instant::now() > deadline {
				break;
			}
			tokio::time::sleep(std::time::Duration::from_millis(200)).await;
		}

		// Trascrizione dei round dalla cronologia + tool usati (ogni assistant con
		// tool_calls = un round del loop).
		let history = state.sessions.lock().unwrap().get("multi").unwrap().history.clone();
		let mut rounds = 0;
		let mut tools_used: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
		eprintln!("── TRASCRIZIONE DEI ROUND:");
		for msg in &history {
			if let Some(calls) = msg["tool_calls"].as_array() {
				rounds += 1;
				for c in calls {
					let name = c["function"]["name"].as_str().unwrap_or("?");
					tools_used.insert(name.to_string());
					eprintln!(
						"   round {rounds}: TOOL {name} args={}",
						c["function"]["arguments"].as_str().unwrap_or("")
					);
				}
			} else if msg["role"] == "tool" {
				let out = msg["content"].as_str().unwrap_or("");
				let short: String = out.chars().take(80).collect();
				eprintln!("           → risultato: {}", short.trim());
			} else if msg["role"] == "assistant"
				&& let Some(t) = msg["content"].as_str()
				&& !t.is_empty()
			{
				eprintln!("   FINALE: {t}");
			}
		}
		eprintln!("── round con tool: {rounds}; tool usati: {tools_used:?}");

		// Diagnostica: se il modello non ha chiamato NESSUN tool, mostra le righe grezze
		// (es. `tool_use_failed` di Groq quando un modello debole impasta la tool-call).
		if rounds == 0 {
			eprintln!("── nessun tool: righe grezze del turno:");
			for l in lines.lock().unwrap().iter() {
				let short: String = l.chars().take(300).collect();
				eprintln!("     {short}");
			}
		}

		let a = std::fs::read_to_string(dir.join("a.txt"));
		let b = std::fs::read_to_string(dir.join("b.txt"));
		eprintln!("── a.txt: {a:?}  b.txt: {b:?}");

		// Assert sugli INVARIANTI DEL LOOP (non sull'IQ del modello): più round, i tool
		// eseguiti dal vivo, e il risultato che BASH ha calcolato deterministicamente
		// lungo la catena di file confinati. seed 128 → a=145 → b=290.
		assert!(rounds >= 2, "il compito a catena deve produrre almeno 2 round: {rounds}");
		assert!(tools_used.contains("bash"), "il loop deve aver eseguito bash dal vivo");
		assert!(
			tools_used.contains("read_file"),
			"il loop deve aver eseguito read_file dal vivo"
		);
		assert!(
			b.expect("b.txt deve esistere").contains("290"),
			"b.txt = (128+17)*2 = 290, calcolato da bash lungo la catena"
		);
		let _ = std::fs::remove_dir_all(&dir);
	}

	#[tokio::test]
	async fn giro_completo_compat_groq_con_done_e_cronologia() {
		let events = [
			r#"{"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":"Ciao"},"finish_reason":null}]}"#,
			r#"{"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":" da Groq"},"finish_reason":"stop"}]}"#,
			r#"{"object":"chat.completion.chunk","choices":[],"usage":{"prompt_tokens":5,"completion_tokens":3}}"#,
			"[DONE]",
		];
		let (base, req_rx) = one_shot_server(sse_response(&events)).await;
		let state = test_state(ProviderKind::Groq, base);

		let (tx, rx) = mpsc::unbounded_channel();
		start_session(
			&state,
			"s1",
			ProviderKind::Groq,
			model("llama-3.3-70b-versatile"),
			None,
			move |l| {
				let _ = tx.send(l);
			},
		);
		run_turn(&state, "s1", "saluta".into(), vec![], vec![], "gsk_test".into()).unwrap();

		// Payload inoltrati in ordine + terminatore sintetico in coda (idempotente:
		// il [DONE] vero era già arrivato, il parser TS ignora il doppione).
		let lines = collect_lines(rx, events.len() + 1).await;
		assert_eq!(&lines[..events.len()], &events[..]);
		assert_eq!(lines.last().map(String::as_str), Some("[DONE]"));

		// La richiesta era Chat Completions: bearer, messages, niente max_tokens.
		let raw = req_rx.await.unwrap();
		assert!(raw.contains("authorization: Bearer gsk_test"), "{raw}");
		assert!(raw.contains(r#""messages""#));
		assert!(raw.contains(r#""include_usage":true"#), "Groq supporta include_usage");
		assert!(!raw.contains(r#""max_tokens""#), "tetto naturale del modello");

		// Cronologia: user + assistant nel formato compat.
		let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
		loop {
			let len = state.sessions.lock().unwrap().get("s1").unwrap().history.len();
			if len == 2 || std::time::Instant::now() > deadline {
				break;
			}
			tokio::time::sleep(std::time::Duration::from_millis(10)).await;
		}
		let map = state.sessions.lock().unwrap();
		let history = &map.get("s1").unwrap().history;
		assert_eq!(history.len(), 2);
		assert_eq!(history[1]["role"], "assistant");
		assert_eq!(history[1]["content"], "Ciao da Groq");
	}

	#[tokio::test]
	async fn http_401_emette_riga_errore_e_non_sporca_la_cronologia_assistant() {
		let body = r#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#;
		let resp = format!(
			"HTTP/1.1 401 Unauthorized\r\ncontent-type: application/json\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{body}",
			body.len()
		);
		let (base, _req) = one_shot_server(resp).await;
		let state = test_state(ProviderKind::Anthropic, base);

		let (tx, rx) = mpsc::unbounded_channel();
		start_session(
			&state,
			"s1",
			ProviderKind::Anthropic,
			model("claude-opus-4-8"),
			None,
			move |l| {
				let _ = tx.send(l);
			},
		);
		run_turn(&state, "s1", "domanda".into(), vec![], vec![], "sk-sbagliata".into()).unwrap();

		let lines = collect_lines(rx, 1).await;
		let v: Value = serde_json::from_str(&lines[0]).unwrap();
		assert_eq!(v["error"]["type"], "authentication_error");
		assert_eq!(v["error"]["message"], "invalid x-api-key");

		// Nessun messaggio assistant appeso: la cronologia resta solo col turno utente.
		tokio::time::sleep(std::time::Duration::from_millis(50)).await;
		let map = state.sessions.lock().unwrap();
		assert_eq!(map.get("s1").unwrap().history.len(), 1);
	}

	#[tokio::test]
	async fn doppio_turno_concorrente_rifiutato_e_stop_preserva_la_sessione() {
		// Server che NON risponde mai → il primo turno resta in volo.
		let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
		let addr = listener.local_addr().unwrap();
		tokio::spawn(async move {
			let _sock = listener.accept().await; // tieni aperta la connessione, zitto
			tokio::time::sleep(std::time::Duration::from_secs(60)).await;
		});
		let state = test_state(ProviderKind::Anthropic, format!("http://{addr}"));

		let (tx, _rx) = mpsc::unbounded_channel();
		start_session(
			&state,
			"s1",
			ProviderKind::Anthropic,
			model("claude-opus-4-8"),
			None,
			move |l| {
				let _ = tx.send(l);
			},
		);
		run_turn(&state, "s1", "primo".into(), vec![], vec![], "sk".into()).unwrap();
		let err = run_turn(&state, "s1", "secondo".into(), vec![], vec![], "sk".into()).unwrap_err();
		assert!(err.contains("già in corso"), "{err}");

		// Stop: aborta il turno in volo, la sessione resta per continuare dopo.
		if let Some(s) = state.sessions.lock().unwrap().get_mut("s1")
			&& let Some(t) = s.turn.take()
		{
			t.abort();
		}
		assert!(state.sessions.lock().unwrap().contains_key("s1"));
	}
}
