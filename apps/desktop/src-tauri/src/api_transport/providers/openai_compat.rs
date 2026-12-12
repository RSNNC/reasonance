//! Provider "OpenAI-compatibili": UN protocollo (Chat Completions + SSE `[DONE]`),
//! tanti endpoint. Copre Cerebras, Groq, OpenRouter, Kimi/Moonshot, Qwen/DashScope,
//! GLM/Zhipu e gli endpoint personalizzati: cambia solo il preset (base URL, header
//! extra, filtri modelli, preferenze di default).
//!
//! Scelte di protocollo:
//!  - `max_tokens` OMESSO: a differenza di Anthropic non è obbligatorio, e ometterlo
//!    lascia al modello il suo tetto naturale (niente tagli arbitrari);
//!  - `stream_options.include_usage` solo sui preset che lo dichiarano (altrove può
//!    essere un 400): il parser TS legge comunque l'usage ovunque compaia;
//!  - cronologia client-side standard `{role, content}`.

use std::collections::BTreeMap;

use serde_json::Value;

use super::{ProviderOps, StreamRequest, ToolCall, TurnSink};
use crate::api_transport::key::ProviderModel;

/// Le differenze per-endpoint di un provider compatibile.
pub struct CompatPreset {
	/// Header extra da mandare su OGNI richiesta (es. attribuzione OpenRouter).
	pub extra_headers: &'static [(&'static str, &'static str)],
	/// Sottostringhe che marcano modelli NON-chat da escludere dalla lista.
	pub non_chat: &'static [&'static str],
	/// Prefissi preferiti (in ordine) per il modello "automatico".
	pub default_prefs: &'static [&'static str],
	/// `stream_options: {include_usage:true}` è supportato? (solo dove verificato:
	/// dove non lo è, mandarlo rischia un 400 su OGNI turno)
	pub include_usage: bool,
	/// Modelli chat documentati, usati SOLO se `/models` risponde 200 ma vuoto/
	/// non-standard (es. Zhipu, dove la lista non è documentata).
	pub fallback_models: &'static [&'static str],
	/// Rimanda il `reasoning_content` nei turni assistant della cronologia
	/// (obbligatorio per Kimi k2.7-code: senza, il modello degrada o errora).
	pub keep_reasoning_in_history: bool,
	/// Path (relativo alla base) per la SOLA validazione chiave, dove la lista
	/// modelli non è autenticata (OpenRouter: `/models` è pubblico → GET `/key`).
	pub validate_path: Option<&'static str>,
}

pub struct CompatOps {
	pub preset: &'static CompatPreset,
}

impl ProviderOps for CompatOps {
	fn models_request(&self, base: &str, key: &str) -> (String, Vec<(&'static str, String)>) {
		(format!("{base}/models"), self.headers(key))
	}

	/// Lista OpenAI-style: `data[].id` (+ `name`/`display_name` se presenti — OpenRouter
	/// li ha; gli altri no). I metadati di tetto output NON sono standard → 0 = ignoto
	/// (tanto `max_tokens` viene omesso nelle richieste).
	fn parse_models(&self, body: &str) -> Vec<ProviderModel> {
		let parsed = self.parse_models_inner(body);
		if !parsed.is_empty() {
			return parsed;
		}
		// Lista assente o non-standard con risposta comunque autenticata → i modelli
		// documentati del preset (la validazione della chiave resta l'HTTP 200).
		self.preset
			.fallback_models
			.iter()
			.map(|id| ProviderModel {
				id: (*id).to_string(),
				display_name: (*id).to_string(),
				max_output_tokens: 0,
				adaptive: false,
				context_window: 0,
			})
			.collect()
	}

	fn default_model<'a>(&self, models: &'a [ProviderModel]) -> Option<&'a ProviderModel> {
		for pref in self.preset.default_prefs {
			// Il match più "recente" fra quelli col prefisso preferito (ordine lessicale).
			if let Some(m) = models.iter().rfind(|m| m.id.starts_with(pref)) {
				return Some(m);
			}
		}
		models.first()
	}

	fn user_message(&self, text: &str, images: &[crate::media::ImageAttachment]) -> Value {
		if images.is_empty() {
			return serde_json::json!({ "role": "user", "content": text });
		}
		// Chat Completions: content ad array, `image_url` come OGGETTO {url: data-URL}.
		let mut content: Vec<Value> = Vec::new();
		if !text.is_empty() {
			content.push(serde_json::json!({ "type": "text", "text": text }));
		}
		for img in images {
			content.push(serde_json::json!({
				"type": "image_url", "image_url": { "url": img.data_url() }
			}));
		}
		serde_json::json!({ "role": "user", "content": content })
	}

	fn stream_request(
		&self,
		base: &str,
		key: &str,
		model: &ProviderModel,
		history: &[Value],
	) -> StreamRequest {
		let mut body = serde_json::json!({
			"model": model.id,
			"messages": history,
			"stream": true,
		});
		if self.preset.include_usage {
			body["stream_options"] = serde_json::json!({ "include_usage": true });
		}
		StreamRequest {
			url: format!("{base}/chat/completions"),
			headers: self.headers(key),
			body,
		}
	}

	fn new_sink(&self) -> Box<dyn TurnSink> {
		Box::new(CompatSink {
			keep_reasoning: self.preset.keep_reasoning_in_history,
			..CompatSink::default()
		})
	}

	/// Chat Completions: un messaggio `system` in testa (#261), il ruolo che i compatibili accettano tutti.
	fn inject_system(&self, body: &mut Value, text: &str) {
		if let Some(messaggi) = body.get_mut("messages").and_then(Value::as_array_mut) {
			messaggi.insert(0, serde_json::json!({ "role": "system", "content": text }));
		}
	}

	/// Formato tool Chat Completions: `{type:"function", function:{name,description,
	/// parameters}}`. I nostri nomi tool rispettano già `^[A-Za-z0-9_-]+$` (niente
	/// punti → nessun problema su Cerebras). Nessun `tool_choice`: il default è "auto"
	/// ovunque (GLM accetta SOLO auto) — è la policy universale della ricerca.
	fn inject_tools(&self, body: &mut Value, tools: &[crate::agent_tools::ToolSpec]) {
		if tools.is_empty() {
			return;
		}
		let arr: Vec<Value> = tools
			.iter()
			.map(|t| {
				serde_json::json!({
					"type": "function",
					"function": {
						"name": t.name,
						"description": t.description,
						"parameters": t.input_schema,
					}
				})
			})
			.collect();
		body["tools"] = Value::Array(arr);
	}

	/// Ogni risultato è un messaggio `role:"tool"` a sé (Chat Completions non li
	/// raggruppa). Non c'è un flag d'errore sul messaggio tool: se il tool è fallito
	/// lo marchiamo nel contenuto, così il modello lo capisce e si corregge.
	fn tool_result_messages(&self, results: &[super::ToolOutcome]) -> Vec<Value> {
		let mut msgs: Vec<Value> = Vec::new();
		for o in results {
			let text = if o.is_error {
				format!("[error] {}", o.output)
			} else {
				o.output.clone()
			};
			msgs.push(serde_json::json!({ "role": "tool", "tool_call_id": o.id, "content": text }));
			// `vedi`: il messaggio `tool` di Chat Completions è solo testo → lo screenshot arriva
			// come messaggio utente `image_url` subito dopo. NB: i provider compat non-multimodali
			// lo ignoreranno, ma è il meglio che il formato consente (verificare al collaudo).
			if let Some(img) = &o.image {
				msgs.push(serde_json::json!({
					"role": "user",
					"content": [{ "type": "image_url", "image_url": { "url": format!("data:image/png;base64,{img}") } }]
				}));
			}
		}
		msgs
	}

	/// `tool_calls[]` del messaggio assistant; `function.arguments` è una STRINGA JSON.
	fn extract_tool_calls(&self, assistant: &Value) -> Vec<ToolCall> {
		let Some(calls) = assistant["tool_calls"].as_array() else {
			return Vec::new();
		};
		calls
			.iter()
			.filter_map(|c| {
				let id = c["id"].as_str()?.to_string();
				let name = c["function"]["name"].as_str().unwrap_or_default().to_string();
				let args = c["function"]["arguments"].as_str().unwrap_or("");
				let input = if args.is_empty() {
					serde_json::json!({})
				} else {
					serde_json::from_str(args).unwrap_or_else(|_| serde_json::json!({}))
				};
				Some(ToolCall { id, name, input })
			})
			.collect()
	}

	fn validate_request(
		&self,
		base: &str,
		key: &str,
	) -> Option<(String, Vec<(&'static str, String)>)> {
		self.preset.validate_path.map(|p| (format!("{base}{p}"), self.headers(key)))
	}

	/// Alcuni compatibili non mandano `[DONE]` (Cerebras non lo documenta): lo
	/// iniettiamo sempre a fine stream pulito — parser e sink sono idempotenti.
	fn end_of_stream_line(&self) -> Option<&'static str> {
		Some("[DONE]")
	}

	fn extract_native_error(&self, body: &str) -> Option<(String, String)> {
		let v: Value = serde_json::from_str(body).ok()?;
		// OpenAI-style {"error":{message,type,code}} — code stringa o numero — oppure
		// TOP-LEVEL {message,type,code} (Cerebras 401, verificato dal vivo).
		let err = v.get("error").unwrap_or(&v);
		let msg = err["message"].as_str()?;
		let kind = err["code"]
			.as_str()
			.map(String::from)
			.or_else(|| err["code"].as_u64().map(|n| n.to_string()))
			.or_else(|| err["type"].as_str().map(String::from))
			.unwrap_or_else(|| "api_error".into());
		Some((kind, msg.to_string()))
	}
}

impl CompatOps {
	fn headers(&self, key: &str) -> Vec<(&'static str, String)> {
		let mut h = vec![("authorization", format!("Bearer {key}"))];
		for (name, value) in self.preset.extra_headers {
			h.push((name, (*value).to_string()));
		}
		h
	}

	/// Lista OpenAI-style: `data[].id` (+ `name` se presente — OpenRouter ce l'ha).
	/// Su OpenRouter scarta i modelli senza output testuale (`architecture.
	/// output_modalities`); altrove il campo manca e il filtro non scatta.
	fn parse_models_inner(&self, body: &str) -> Vec<ProviderModel> {
		let Ok(v) = serde_json::from_str::<Value>(body) else {
			return Vec::new();
		};
		let Some(data) = v["data"].as_array() else {
			return Vec::new();
		};
		let mut models: Vec<ProviderModel> = data
			.iter()
			.filter_map(|m| {
				let id = m["id"].as_str()?;
				let lower = id.to_lowercase();
				if self.preset.non_chat.iter().any(|s| lower.contains(s)) {
					return None;
				}
				if let Some(outs) = m["architecture"]["output_modalities"].as_array()
					&& !outs.iter().any(|o| o == "text")
				{
					return None;
				}
				// chi li dichiara (Lumo): i modelli ritirati e quelli che non fanno chat non si offrono
				if m["archived"].as_bool() == Some(true)
					|| m["capabilities"]["completion_chat"].as_bool() == Some(false)
				{
					return None;
				}
				let display_name = m["name"]
					.as_str()
					.or_else(|| m["display_name"].as_str())
					.unwrap_or(id)
					.to_string();
				Some(ProviderModel {
					id: id.to_string(),
					display_name,
					max_output_tokens: 0, // ignoto e non serve: max_tokens è omesso
					adaptive: false,
					// la finestra di contesto, dove il fornitore la dice (Lumo: `max_context_length`); 0 = ignota
					context_window: m["max_context_length"].as_u64().unwrap_or(0),
				})
			})
			.collect();
		models.sort_by(|a, b| a.id.cmp(&b.id));
		models
	}
}

/// Ricostruisce il turno assistant: concatena i `delta.content` e accumula i
/// `delta.tool_calls` (per `index`; `arguments` arriva a frammenti); completo su
/// `finish_reason` o `[DONE]`. Il reasoning entra nella cronologia SOLO dove il
/// provider lo esige (Kimi: `keep_reasoning_in_history`).
#[derive(Default)]
struct CompatSink {
	text: String,
	reasoning: String,
	completed: bool,
	keep_reasoning: bool,
	/// index → chiamata tool in costruzione (l'ordine per index va preservato).
	tool_calls: BTreeMap<u64, ToolCallAcc>,
}

/// Una `tool_call` in costruzione dallo streaming: id e nome arrivano una volta,
/// gli `arguments` a frammenti (o in un colpo: alcuni provider non li spezzano).
#[derive(Default)]
struct ToolCallAcc {
	id: String,
	name: String,
	arguments: String,
}

impl TurnSink for CompatSink {
	fn push(&mut self, data: &str) {
		if data.trim() == "[DONE]" {
			self.completed = true;
			return;
		}
		let Ok(v) = serde_json::from_str::<Value>(data) else { return };
		let choice = &v["choices"][0];
		if let Some(t) = choice["delta"]["content"].as_str() {
			self.text.push_str(t);
		}
		if self.keep_reasoning
			&& let Some(r) = choice["delta"]["reasoning_content"].as_str()
		{
			self.reasoning.push_str(r);
		}
		if let Some(tcs) = choice["delta"]["tool_calls"].as_array() {
			for tc in tcs {
				let idx = tc["index"].as_u64().unwrap_or(0);
				let acc = self.tool_calls.entry(idx).or_default();
				if let Some(id) = tc["id"].as_str()
					&& !id.is_empty()
				{
					acc.id = id.to_string();
				}
				if let Some(name) = tc["function"]["name"].as_str()
					&& !name.is_empty()
				{
					acc.name = name.to_string();
				}
				if let Some(args) = tc["function"]["arguments"].as_str() {
					acc.arguments.push_str(args);
				}
			}
		}
		if choice["finish_reason"].as_str().is_some() {
			self.completed = true;
		}
	}

	fn finish(self: Box<Self>) -> Option<Value> {
		let CompatSink { text, reasoning, completed, keep_reasoning, tool_calls } = *self;
		if !completed {
			return None;
		}
		let has_tools = !tool_calls.is_empty();
		// Turno vuoto e senza tool → niente cronologia (turno interrotto/rifiuto).
		if text.is_empty() && !has_tools {
			return None;
		}
		// Con i tool il `content` può essere assente: null è accettato ovunque.
		let content = if text.is_empty() { Value::Null } else { Value::String(text) };
		let mut msg = serde_json::json!({ "role": "assistant", "content": content });
		if keep_reasoning && !reasoning.is_empty() {
			msg["reasoning_content"] = Value::String(reasoning);
		}
		if has_tools {
			let calls: Vec<Value> = tool_calls
				.into_values()
				.map(|c| {
					serde_json::json!({
						"id": c.id,
						"type": "function",
						"function": { "name": c.name, "arguments": c.arguments }
					})
				})
				.collect();
			msg["tool_calls"] = Value::Array(calls);
		}
		Some(msg)
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	static PRESET: CompatPreset = CompatPreset {
		extra_headers: &[("x-test", "reasonance")],
		non_chat: &["whisper", "tts", "embedding", "guard"],
		default_prefs: &["llama-4", "llama"],
		include_usage: true,
		fallback_models: &["modello-di-riserva"],
		keep_reasoning_in_history: false,
		validate_path: Some("/key"),
	};
	static OPS: CompatOps = CompatOps { preset: &PRESET };

	#[test]
	fn parse_models_filtra_i_non_chat_e_usa_name_se_presente() {
		let body = r#"{"data":[
			{"id":"llama-4-maverick","object":"model"},
			{"id":"vendor/bello","name":"Bello 9000"},
			{"id":"whisper-large-v3"},
			{"id":"llama-guard-4"},
			{"id":"tts-1"}
		]}"#;
		let models = OPS.parse_models(body);
		let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
		assert_eq!(ids, vec!["llama-4-maverick", "vendor/bello"]);
		assert_eq!(models[1].display_name, "Bello 9000");
		// Corpo illeggibile: senza riserva nel preset → vuoto; con riserva → la riserva
		// (qui il preset di test ce l'ha: comportamento verificato nel test dedicato).
		assert_eq!(OPS.parse_models("non-json")[0].id, "modello-di-riserva");
	}

	/// La lista di Lumo (developer.proton.me/lumo-api/reference/models): `archived`, `capabilities` e
	/// `max_context_length`. Valgono per qualunque compatibile che li dichiari; chi non li ha non cambia.
	#[test]
	fn parse_models_lumo_scarta_gli_archiviati_e_legge_il_contesto() {
		let body = r#"{"object":"list","data":[
			{"id":"lumo-max","name":"Lumo Max","max_context_length":128000,"archived":false,
			 "capabilities":{"completion_chat":true,"function_calling":true,"vision":true}},
			{"id":"lumo-lite","name":"Lumo Lite","archived":false,"capabilities":{"completion_chat":true}},
			{"id":"lumo-vecchio","name":"Lumo 1","archived":true,"capabilities":{"completion_chat":true}},
			{"id":"lumo-immagini","capabilities":{"completion_chat":false}}
		]}"#;
		let lumo = super::super::ops(crate::api_transport::ProviderKind::Lumo);
		let models = lumo.parse_models(body);
		let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
		assert_eq!(ids, vec!["lumo-lite", "lumo-max"]);
		assert_eq!(models[1].display_name, "Lumo Max");
		assert_eq!(models[1].context_window, 128_000);
		assert_eq!(models[0].context_window, 0); // non lo dice: ignota
		// l'automatico è il più economico
		assert_eq!(lumo.default_model(&models).unwrap().id, "lumo-lite");
		// l'indirizzo e la chiave: Chat Completions sotto /v1, Bearer
		let r = lumo.stream_request(
			crate::api_transport::ProviderKind::Lumo.default_base_url(),
			"chiave",
			&models[0],
			&[lumo.user_message("ciao", &[])],
		);
		assert_eq!(r.url, "https://lumo-api.proton.me/v1/chat/completions");
		assert!(r.headers.iter().any(|(h, v)| h.eq_ignore_ascii_case("authorization") && v == "Bearer chiave"));
	}

	#[test]
	fn default_model_segue_le_preferenze_del_preset() {
		let body = r#"{"data":[{"id":"zzz"},{"id":"llama-3.3-70b"},{"id":"llama-4-scout"},{"id":"llama-4-maverick"}]}"#;
		let models = OPS.parse_models(body);
		// Prefisso "llama-4" → il più recente in ordine lessicale fra quelli.
		assert_eq!(OPS.default_model(&models).unwrap().id, "llama-4-scout");
		// Nessuna preferenza applicabile → il primo.
		let solo = OPS.parse_models(r#"{"data":[{"id":"aaa"},{"id":"zzz"}]}"#);
		assert_eq!(OPS.default_model(&solo).unwrap().id, "aaa");
	}

	#[test]
	fn stream_request_chat_completions_senza_max_tokens() {
		let models = OPS.parse_models(r#"{"data":[{"id":"llama-4-maverick"}]}"#);
		let history = vec![OPS.user_message("ciao", &[])];
		let r = OPS.stream_request("https://x/openai/v1", "gsk_abc", &models[0], &history);
		assert_eq!(r.url, "https://x/openai/v1/chat/completions");
		assert_eq!(r.body["stream"], true);
		assert_eq!(r.body["messages"][0]["content"], "ciao");
		assert_eq!(r.body["stream_options"]["include_usage"], true);
		assert!(r.body.get("max_tokens").is_none(), "omesso: tetto naturale del modello");
		assert!(r.headers.iter().any(|(k, v)| *k == "authorization" && v == "Bearer gsk_abc"));
		assert!(r.headers.iter().any(|(k, v)| *k == "x-test" && v == "reasonance"));
	}

	static MINIMAL: CompatPreset = CompatPreset {
		extra_headers: &[],
		non_chat: &[],
		default_prefs: &[],
		include_usage: false,
		fallback_models: &[],
		keep_reasoning_in_history: false,
		validate_path: None,
	};

	#[test]
	fn stream_request_senza_include_usage_quando_il_preset_non_lo_supporta() {
		static OPS2: CompatOps = CompatOps { preset: &MINIMAL };
		let models = OPS2.parse_models(r#"{"data":[{"id":"m"}]}"#);
		let r = OPS2.stream_request("https://x/v1", "sk", &models[0], &[]);
		assert!(r.body.get("stream_options").is_none());
	}

	#[test]
	fn lista_vuota_o_non_standard_ricade_sui_modelli_del_preset() {
		// 200 con corpo non-standard (es. Zhipu): la chiave è valida, la lista no.
		let m = OPS.parse_models(r#"{"boh": []}"#);
		assert_eq!(m.len(), 1);
		assert_eq!(m[0].id, "modello-di-riserva");
		// Preset senza riserva → vuoto (il chiamante segnala "nessun modello").
		static OPS2: CompatOps = CompatOps { preset: &MINIMAL };
		assert!(OPS2.parse_models(r#"{"boh": []}"#).is_empty());
	}

	#[test]
	fn openrouter_valida_su_get_key_e_filtra_le_modalita_non_testuali() {
		let (url, headers) = OPS.validate_request("https://x/api/v1", "sk-or-abc").unwrap();
		assert_eq!(url, "https://x/api/v1/key");
		assert!(headers.iter().any(|(k, v)| *k == "authorization" && v.contains("sk-or-abc")));
		static OPS2: CompatOps = CompatOps { preset: &MINIMAL };
		assert!(OPS2.validate_request("https://x", "sk").is_none());

		// Modelli con output non testuale (OpenRouter) esclusi dal selettore chat.
		let body = r#"{"data":[
			{"id":"a/testo","architecture":{"output_modalities":["text"]}},
			{"id":"b/immagini","architecture":{"output_modalities":["image"]}},
			{"id":"c/senza-campo"}
		]}"#;
		let ids: Vec<String> = OPS.parse_models(body).into_iter().map(|m| m.id).collect();
		assert_eq!(ids, vec!["a/testo", "c/senza-campo"]);
	}

	#[test]
	fn terminatore_sintetico_e_idempotenza_del_sink() {
		assert_eq!(OPS.end_of_stream_line(), Some("[DONE]"));
		// Doppio [DONE] (uno vero + uno sintetico) → nessun problema.
		let mut sink = CompatSink::default();
		sink.push(r#"{"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}"#);
		sink.push("[DONE]");
		sink.push("[DONE]");
		assert_eq!(Box::new(sink).finish().unwrap()["content"], "ok");
	}

	#[test]
	fn kimi_round_trip_del_reasoning_nella_cronologia() {
		let mut sink = CompatSink { keep_reasoning: true, ..CompatSink::default() };
		sink.push(r#"{"choices":[{"delta":{"reasoning_content":"penso "},"finish_reason":null}]}"#);
		sink.push(r#"{"choices":[{"delta":{"reasoning_content":"forte"},"finish_reason":null}]}"#);
		sink.push(r#"{"choices":[{"delta":{"content":"Fatto"},"finish_reason":"stop"}]}"#);
		let msg = Box::new(sink).finish().unwrap();
		assert_eq!(msg["content"], "Fatto");
		assert_eq!(
			msg["reasoning_content"], "penso forte",
			"kimi-k2.7-code esige il reasoning nei turni assistant rimandati"
		);
	}

	#[test]
	fn extract_native_error_top_level_stile_cerebras() {
		// Verificato dal vivo: Cerebras 401 senza involucro "error".
		let body = r#"{"message":"Wrong API Key","type":"invalid_request_error","param":"api_key","code":"wrong_api_key"}"#;
		let (kind, msg) = OPS.extract_native_error(body).unwrap();
		assert_eq!(kind, "wrong_api_key");
		assert_eq!(msg, "Wrong API Key");
	}

	#[test]
	fn sink_concatena_content_ignora_il_reasoning_e_chiude_su_finish_o_done() {
		let mut sink = CompatSink::default();
		sink.push(r#"{"choices":[{"delta":{"reasoning_content":"penso"},"finish_reason":null}]}"#);
		sink.push(r#"{"choices":[{"delta":{"content":"Ci"},"finish_reason":null}]}"#);
		sink.push(r#"{"choices":[{"delta":{"content":"ao!"},"finish_reason":"stop"}]}"#);
		sink.push("[DONE]");
		let msg = Box::new(sink).finish().expect("turno completo");
		assert_eq!(msg["role"], "assistant");
		assert_eq!(msg["content"], "Ciao!", "il reasoning NON entra nella cronologia");

		let mut broken = CompatSink::default();
		broken.push(r#"{"choices":[{"delta":{"content":"parzia"},"finish_reason":null}]}"#);
		assert!(Box::new(broken).finish().is_none(), "senza fine turno → niente cronologia");
	}

	#[test]
	fn extract_native_error_openai_style_con_code_stringa_o_numero() {
		let s = r#"{"error":{"message":"Invalid API Key","type":"invalid_request_error","code":"invalid_api_key"}}"#;
		let (kind, msg) = OPS.extract_native_error(s).unwrap();
		assert_eq!(kind, "invalid_api_key");
		assert_eq!(msg, "Invalid API Key");
		let n = r#"{"error":{"message":"boom","code":1210}}"#;
		let (kind, _) = OPS.extract_native_error(n).unwrap();
		assert_eq!(kind, "1210");
		assert!(OPS.extract_native_error("<html>").is_none());
	}
}
