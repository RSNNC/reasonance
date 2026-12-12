//! Provider Google Gemini: API classica `generateContent` su
//! `generativelanguage.googleapis.com/v1beta` (SSE via `:streamGenerateContent?alt=sse`).
//!
//! Scelte verificate (ricerca 2026-07, con prove dal vivo sugli errori):
//!  - header `x-goog-api-key` (raccomandato; il query param può finire nei log);
//!  - restiamo sull'API classica stateless (`contents[]` client-side): la nuova
//!    Interactions API è stateful/server-side, l'opposto del nostro modello;
//!  - chiave INVALIDA = HTTP 400 con reason `API_KEY_INVALID` (non 401!),
//!    chiave assente/permessi = 403 → override di `models_error`;
//!  - la lista modelli HA i metadati: filtriamo per `supportedGenerationMethods`
//!    contenente "generateContent" e usiamo `outputTokenLimit` reale;
//!  - niente `thinkingConfig` in v1 (i default per-modello vanno bene; niente
//!    campi che possano fallire su modelli più vecchi).

use crate::parola;
use serde_json::Value;

use super::{ProviderOps, StreamRequest, ToolCall, TurnSink};
use crate::api_transport::key::{request_max_tokens, ProviderModel};

pub struct GoogleOps;

impl ProviderOps for GoogleOps {
	fn models_request(&self, base: &str, key: &str) -> (String, Vec<(&'static str, String)>) {
		(
			format!("{base}/v1beta/models?pageSize=200"),
			vec![("x-goog-api-key", key.to_string())],
		)
	}

	fn parse_models(&self, body: &str) -> Vec<ProviderModel> {
		let Ok(v) = serde_json::from_str::<Value>(body) else {
			return Vec::new();
		};
		let Some(models) = v["models"].as_array() else {
			return Vec::new();
		};
		models
			.iter()
			.filter_map(|m| {
				// Chat-capable = supporta generateContent (pattern documentato).
				let methods = m["supportedGenerationMethods"].as_array()?;
				if !methods.iter().any(|x| x == "generateContent") {
					return None;
				}
				// `name` arriva come "models/gemini-…": nell'URL serve l'ID nudo.
				let name = m["name"].as_str()?;
				let id = name.strip_prefix("models/").unwrap_or(name).to_string();
				let display_name = m["displayName"].as_str().unwrap_or(&id).to_string();
				let max_output_tokens = m["outputTokenLimit"].as_u64().unwrap_or(8_192);
				// La finestra reale la dà Google gratis (finora la scartavamo). 0 se assente.
				let context_window = m["inputTokenLimit"].as_u64().unwrap_or(0);
				Some(ProviderModel {
					id,
					display_name,
					max_output_tokens,
					adaptive: false,
					context_window
				})
			})
			.collect()
	}

	/// "Automatico" = `gemini-3.5-flash` (il default GA raccomandato da Google),
	/// altrimenti il primo flash GA, altrimenti il primo della lista.
	fn default_model<'a>(&self, models: &'a [ProviderModel]) -> Option<&'a ProviderModel> {
		models
			.iter()
			.find(|m| m.id == "gemini-3.5-flash")
			.or_else(|| models.iter().find(|m| m.id.contains("flash") && !m.id.contains("preview")))
			.or_else(|| models.first())
	}

	fn user_message(&self, text: &str, images: &[crate::media::ImageAttachment]) -> Value {
		let mut parts: Vec<Value> = Vec::new();
		if !text.is_empty() {
			parts.push(serde_json::json!({ "text": text }));
		}
		for img in images {
			parts.push(serde_json::json!({
				"inline_data": { "mime_type": img.media_type, "data": img.data }
			}));
		}
		serde_json::json!({ "role": "user", "parts": parts })
	}

	/// PDF → part `inline_data` (Gemini accetta application/pdf oltre alle immagini).
	fn attach_pdfs(&self, msg: &mut Value, pdfs: &[crate::media::DocumentAttachment]) {
		if let Some(parts) = msg["parts"].as_array_mut() {
			for d in pdfs {
				parts.push(d.gemini_part());
			}
		}
	}

	fn assistant_message(&self, text: &str) -> Value {
		serde_json::json!({ "role": "model", "parts": [{ "text": text }] })
	}

	fn stream_request(
		&self,
		base: &str,
		key: &str,
		model: &ProviderModel,
		history: &[Value],
	) -> StreamRequest {
		StreamRequest {
			url: format!("{base}/v1beta/models/{}:streamGenerateContent?alt=sse", model.id),
			headers: vec![("x-goog-api-key", key.to_string())],
			body: serde_json::json!({
				"contents": history,
				"generationConfig": { "maxOutputTokens": request_max_tokens(model) }
			}),
		}
	}

	fn new_sink(&self) -> Box<dyn TurnSink> {
		Box::new(GeminiSink::default())
	}

	/// Gemini: `systemInstruction` con le sue `parts` (#261).
	fn inject_system(&self, body: &mut Value, text: &str) {
		body["systemInstruction"] = serde_json::json!({ "parts": [{ "text": text }] });
	}

	/// Formato tool Gemini: `tools:[{functionDeclarations:[{name,description,
	/// parameters}]}]`. Nessun `toolConfig` → modalità AUTO (default).
	fn inject_tools(&self, body: &mut Value, tools: &[crate::agent_tools::ToolSpec]) {
		if tools.is_empty() {
			return;
		}
		let decls: Vec<Value> = tools
			.iter()
			.map(|t| {
				serde_json::json!({
					"name": t.name,
					"description": t.description,
					"parameters": t.input_schema,
				})
			})
			.collect();
		body["tools"] = serde_json::json!([{ "functionDeclarations": decls }]);
	}

	/// I risultati tornano in UN content `role:"user"` con un `functionResponse` per
	/// ciascuno, DOPO il turno-model con le chiamate (Gemini 3: prima tutte le call —
	/// coi loro thoughtSignature — poi tutte le risposte, o è 400). Correlazione per
	/// nome (Gemini non ha un call_id).
	fn tool_result_messages(&self, results: &[super::ToolOutcome]) -> Vec<Value> {
		let mut parts: Vec<Value> = Vec::new();
		for o in results {
			let text = if o.is_error {
				format!("[error] {}", o.output)
			} else {
				o.output.clone()
			};
			parts.push(serde_json::json!({
				"functionResponse": { "name": o.id, "response": { "output": text } }
			}));
			// `vedi`: lo screenshot come part `inline_data` nello stesso content (Gemini accetta
			// parti miste). Il functionResponse non porta immagini nel suo `response`.
			if let Some(img) = &o.image {
				parts.push(serde_json::json!({
					"inline_data": { "mime_type": "image/png", "data": img }
				}));
			}
		}
		vec![serde_json::json!({ "role": "user", "parts": parts })]
	}

	/// Le chiamate sono part `functionCall` del content model; `args` è già un OGGETTO.
	fn extract_tool_calls(&self, assistant: &Value) -> Vec<ToolCall> {
		let Some(parts) = assistant["parts"].as_array() else {
			return Vec::new();
		};
		parts
			.iter()
			.filter_map(|p| {
				let fc = p.get("functionCall")?;
				let name = fc["name"].as_str().unwrap_or_default().to_string();
				let input = if fc["args"].is_object() {
					fc["args"].clone()
				} else {
					serde_json::json!({})
				};
				// Gemini non ha call_id: l'id di correlazione è il nome.
				Some(ToolCall { id: name.clone(), name, input })
			})
			.collect()
	}

	fn models_error(&self, status: u16, body: &str) -> String {
		// Verificato dal vivo (2026-07-03): chiave stile AIza invalida → 400 API_KEY_INVALID;
		// stringa non riconosciuta come API key (es. AQ. malformata) → 401 UNAUTHENTICATED;
		// chiave assente/limitata → 403.
		if status == 400 && body.contains("API_KEY_INVALID") {
			return parola!("rust_api_chiave_non_valida");
		}
		match status {
			401 => parola!("rust_api_chiave_non_valida_google"),
			403 => parola!("rust_api_chiave_senza_permessi_google"),
			429 => parola!("rust_api_troppe_richieste"),
			s => parola!("rust_api_errore_provider", status = s),
		}
	}

	fn extract_native_error(&self, body: &str) -> Option<(String, String)> {
		let v: Value = serde_json::from_str(body).ok()?;
		let err = v.get("error")?;
		let msg = err["message"].as_str()?;
		let kind = err["details"]
			.as_array()
			.and_then(|d| d.iter().find_map(|x| x["reason"].as_str()))
			.or_else(|| err["status"].as_str())
			.unwrap_or("api_error");
		Some((kind.to_string(), msg.to_string()))
	}
}

/// Ricostruisce il turno `model` dai chunk (ogni `data:` è una GenerateContentResponse
/// completa): concatena i part di testo NON-thought e PRESERVA i part `functionCall`
/// interi — col loro `thoughtSignature` — perché Gemini 3 li esige INTATTI nel replay
/// (senza, 400 «missing a thought_signature»). Completo al chunk con `finishReason`.
#[derive(Default)]
struct GeminiSink {
	text: String,
	/// Part `functionCall` così come ricevuti (con thoughtSignature): vanno rimandati.
	fn_parts: Vec<Value>,
	completed: bool,
}

impl TurnSink for GeminiSink {
	fn push(&mut self, data: &str) {
		let Ok(v) = serde_json::from_str::<Value>(data) else { return };
		let candidate = &v["candidates"][0];
		if let Some(parts) = candidate["content"]["parts"].as_array() {
			for p in parts {
				if p.get("functionCall").is_some() {
					// Preserva il part INTERO (functionCall + thoughtSignature) per il replay.
					self.fn_parts.push(p.clone());
					continue;
				}
				if p["thought"].as_bool() == Some(true) {
					continue; // sommari di ragionamento: non fanno parte della risposta
				}
				if let Some(t) = p["text"].as_str() {
					self.text.push_str(t);
				}
			}
		}
		if candidate["finishReason"].as_str().is_some() {
			self.completed = true;
		}
	}

	fn finish(self: Box<Self>) -> Option<Value> {
		if !self.completed || (self.text.is_empty() && self.fn_parts.is_empty()) {
			return None;
		}
		// Testo (se c'è) poi le chiamate, preservando l'ordine di arrivo delle call.
		let mut parts: Vec<Value> = Vec::new();
		if !self.text.is_empty() {
			parts.push(serde_json::json!({ "text": self.text }));
		}
		parts.extend(self.fn_parts);
		Some(serde_json::json!({ "role": "model", "parts": parts }))
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	const MODELS_JSON: &str = r#"{"models":[
		{"name":"models/gemini-3.5-flash","displayName":"Gemini 3.5 Flash",
		 "inputTokenLimit":1048576,"outputTokenLimit":65536,
		 "supportedGenerationMethods":["generateContent","countTokens"]},
		{"name":"models/gemini-3.1-pro-preview","displayName":"Gemini 3.1 Pro Preview",
		 "outputTokenLimit":65536,"supportedGenerationMethods":["generateContent"]},
		{"name":"models/text-embedding-004","displayName":"Embedding",
		 "supportedGenerationMethods":["embedContent"]}
	]}"#;

	#[test]
	fn parse_models_filtra_generate_content_e_toglie_il_prefisso() {
		let models = GoogleOps.parse_models(MODELS_JSON);
		let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
		assert_eq!(ids, vec!["gemini-3.5-flash", "gemini-3.1-pro-preview"]);
		assert_eq!(models[0].display_name, "Gemini 3.5 Flash");
		assert_eq!(models[0].max_output_tokens, 65_536, "outputTokenLimit reale");
		// #61: la finestra reale arriva gratis da inputTokenLimit; 0 se il campo manca.
		assert_eq!(models[0].context_window, 1_048_576, "inputTokenLimit → context_window");
		assert_eq!(models[1].context_window, 0, "senza inputTokenLimit → 0 (ignota)");
		assert!(GoogleOps.parse_models("non-json").is_empty());
	}

	#[test]
	fn default_model_preferisce_gemini_35_flash() {
		let models = GoogleOps.parse_models(MODELS_JSON);
		assert_eq!(GoogleOps.default_model(&models).unwrap().id, "gemini-3.5-flash");
	}

	#[test]
	fn stream_request_v1beta_con_header_e_contents() {
		let models = GoogleOps.parse_models(MODELS_JSON);
		let history = vec![GoogleOps.user_message("ciao", &[])];
		let r = GoogleOps.stream_request("https://x", "AQ.abc", &models[0], &history);
		assert_eq!(
			r.url,
			"https://x/v1beta/models/gemini-3.5-flash:streamGenerateContent?alt=sse"
		);
		assert!(r.headers.iter().any(|(k, v)| *k == "x-goog-api-key" && v == "AQ.abc"));
		assert_eq!(r.body["contents"][0]["role"], "user");
		assert_eq!(r.body["contents"][0]["parts"][0]["text"], "ciao");
		assert_eq!(r.body["generationConfig"]["maxOutputTokens"], 64_000);
		assert!(r.body.get("thinkingConfig").is_none(), "default del modello in v1");
	}

	#[test]
	fn sink_concatena_i_chunk_ignora_i_thought_e_chiude_su_finish_reason() {
		let mut sink = GeminiSink::default();
		sink.push(r#"{"candidates":[{"content":{"role":"model","parts":[{"text":"Sto pensando","thought":true}]}}]}"#);
		sink.push(r#"{"candidates":[{"content":{"role":"model","parts":[{"text":"Ci"}]}}]}"#);
		sink.push(r#"{"candidates":[{"content":{"role":"model","parts":[{"text":"ao!"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":4,"candidatesTokenCount":3}}"#);
		let msg = Box::new(sink).finish().expect("turno completo");
		assert_eq!(msg["role"], "model", "il ruolo Gemini è model, non assistant");
		assert_eq!(msg["parts"][0]["text"], "Ciao!");

		// Turno senza finishReason (interrotto) → None.
		let mut broken = GeminiSink::default();
		broken.push(r#"{"candidates":[{"content":{"parts":[{"text":"parzia"}]}}]}"#);
		assert!(Box::new(broken).finish().is_none());
	}

	#[test]
	fn inject_tools_usa_function_declarations() {
		use crate::agent_tools;
		let mut body = serde_json::json!({ "contents": [] });
		GoogleOps.inject_tools(&mut body, &agent_tools::specs());
		let decls = body["tools"][0]["functionDeclarations"].as_array().unwrap();
		assert!(decls.iter().any(|d| d["name"] == "write_file"));
		assert!(decls[0].get("parameters").is_some());
	}

	#[test]
	fn tool_result_e_extract_gemini() {
		// Risultati → UN content user con functionResponse per nome.
		let msgs = GoogleOps.tool_result_messages(&[super::super::ToolOutcome {
			id: "bash".into(),
			output: "ok".into(),
			is_error: false,
			image: None,
		}]);
		assert_eq!(msgs[0]["role"], "user");
		assert_eq!(msgs[0]["parts"][0]["functionResponse"]["name"], "bash");
		assert_eq!(msgs[0]["parts"][0]["functionResponse"]["response"]["output"], "ok");

		// `vedi`: functionResponse + una part inline_data con lo screenshot.
		let con_img = GoogleOps.tool_result_messages(&[super::super::ToolOutcome {
			id: "browser_see".into(),
			output: "screenshot".into(),
			is_error: false,
			image: Some("BASE64PNG".into()),
		}]);
		assert_eq!(con_img[0]["parts"][1]["inline_data"]["data"], "BASE64PNG");
		assert_eq!(con_img[0]["parts"][1]["inline_data"]["mime_type"], "image/png");

		// Estrazione: functionCall con args OGGETTO; id = nome (Gemini non ha call_id).
		let assistant = serde_json::json!({
			"role": "model",
			"parts": [
				{ "functionCall": { "name": "write_file", "args": { "path": "a.txt" } },
				  "thoughtSignature": "SIGN123" }
			]
		});
		let calls = GoogleOps.extract_tool_calls(&assistant);
		assert_eq!(calls.len(), 1);
		assert_eq!(calls[0].name, "write_file");
		assert_eq!(calls[0].id, "write_file");
		assert_eq!(calls[0].input["path"], "a.txt");
	}

	#[test]
	fn sink_preserva_functioncall_col_thought_signature() {
		let mut sink = GeminiSink::default();
		// Un thought (scartato) + un functionCall con thoughtSignature (da preservare).
		sink.push(r#"{"candidates":[{"content":{"role":"model","parts":[{"text":"rifletto","thought":true}]}}]}"#);
		sink.push(
			r#"{"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"bash","args":{"command":"ls"}},"thoughtSignature":"SIG_ABC"}]},"finishReason":"STOP"}]}"#,
		);
		let msg = Box::new(sink).finish().expect("turno con tool");
		let parts = msg["parts"].as_array().unwrap();
		assert_eq!(parts.len(), 1, "niente testo, solo la functionCall");
		assert_eq!(parts[0]["functionCall"]["name"], "bash");
		assert_eq!(
			parts[0]["thoughtSignature"], "SIG_ABC",
			"il thoughtSignature va rimandato INTATTO (Gemini 3, pena 400)"
		);
	}

	#[test]
	fn models_error_riconosce_i_tre_percorsi_di_chiave_invalida() {
		// Chiave AIza invalida (verificato live): 400 con API_KEY_INVALID.
		let body = r#"{"error":{"code":400,"message":"API key not valid.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}"#;
		assert!(GoogleOps.models_error(400, body).contains("non valida"));
		// Stringa non riconosciuta come API key (verificato live): 401 UNAUTHENTICATED.
		assert!(GoogleOps.models_error(401, "{}").contains("non valida"));
		assert!(GoogleOps.models_error(403, "{}").contains("permessi"));
		assert!(GoogleOps.models_error(500, "").contains("500"));
	}

	#[test]
	fn attach_pdfs_aggiunge_inline_data_pdf() {
		let mut msg = GoogleOps.user_message("ciao", &[]);
		let pdf = crate::media::DocumentAttachment {
			media_type: "application/pdf".into(),
			data: "X".into(),
			name: "a.pdf".into(),
		};
		GoogleOps.attach_pdfs(&mut msg, &[pdf]);
		let parts = msg["parts"].as_array().unwrap();
		assert_eq!(parts[0]["text"], "ciao");
		assert_eq!(parts[1]["inline_data"]["mime_type"], "application/pdf");
		assert_eq!(parts[1]["inline_data"]["data"], "X");
	}

	#[test]
	fn extract_native_error_usa_reason_dei_details() {
		let body = r#"{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID"}]}}"#;
		let (kind, msg) = GoogleOps.extract_native_error(body).unwrap();
		assert_eq!(kind, "API_KEY_INVALID");
		assert!(msg.contains("API key not valid"));
	}
}
