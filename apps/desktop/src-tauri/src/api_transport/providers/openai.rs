//! Provider OpenAI: Responses API (`/v1/responses`, SSE) + `/v1/models`.
//!
//! Scelte verificate (ricerca 2026-07): la Responses API è quella raccomandata per
//! le integrazioni nuove (Chat Completions resta supportata ma legacy); restiamo
//! STATELESS con `store:false` e cronologia client-side in `input` (mai
//! `previous_response_id`); NIENTE parametro `reasoning` in v1 — i sommari di
//! ragionamento richiedono un'org "Verified" e un 400 a sorpresa non è accettabile;
//! niente `temperature`/`top_p` (errore sui modelli reasoning).
//!
//! `/v1/models` NON espone metadati di capacità → filtriamo la lista per famiglia
//! (gpt-5 e successive, o3*, o4*: tutte chat-capable con tetto output ≥64k) e usiamo un
//! `max_output_tokens` prudente ma ampio (il tetto conta anche i token di reasoning).

use serde_json::Value;

use super::{ProviderOps, StreamRequest, ToolCall, TurnSink};
use crate::api_transport::key::ProviderModel;

/// Tetto di output usato nelle richieste (entro il minimo delle famiglie ammesse).
const MAX_OUTPUT_TOKENS: u64 = 32_768;

pub struct OpenAiOps;

impl ProviderOps for OpenAiOps {
	fn models_request(&self, base: &str, key: &str) -> (String, Vec<(&'static str, String)>) {
		(format!("{base}/v1/models"), vec![("authorization", format!("Bearer {key}"))])
	}

	/// La lista OpenAI è piatta (id/owned_by, senza capacità): teniamo le famiglie
	/// chat attuali (gpt-5 e successive, o3*, o4*) ed escludiamo i modelli non-chat per suffisso.
	fn parse_models(&self, body: &str) -> Vec<ProviderModel> {
		let Ok(v) = serde_json::from_str::<Value>(body) else {
			return Vec::new();
		};
		let Some(data) = v["data"].as_array() else {
			return Vec::new();
		};
		let mut models: Vec<ProviderModel> = data
			.iter()
			.filter_map(|m| m["id"].as_str())
			.filter(|id| is_chat_model(id))
			.map(|id| ProviderModel {
				id: id.to_string(),
				display_name: id.to_string(),
				max_output_tokens: MAX_OUTPUT_TOKENS,
				adaptive: false, // il reasoning c'è ma non lo pilotiamo in v1
				context_window: 0, // `/v1/models` di OpenAI non espone la finestra
			})
			.collect();
		// Ordine stabile e leggibile nel selettore (la lista API non è ordinata).
		models.sort_by(|a, b| b.id.cmp(&a.id));
		models
	}

	/// "Automatico" = il modello di punta della versione più recente (`gpt-6.3-astra`, `gpt-5.5`),
	/// altrimenti il primo dell'elenco.
	fn default_model<'a>(&self, models: &'a [ProviderModel]) -> Option<&'a ProviderModel> {
		models
			.iter()
			.filter_map(|m| versione_di_punta(&m.id).map(|v| (v, m)))
			.max_by_key(|(v, _)| *v)
			.map(|(_, m)| m)
			.or_else(|| models.first())
	}

	fn user_message(&self, text: &str, images: &[crate::media::ImageAttachment]) -> Value {
		if images.is_empty() {
			return serde_json::json!({ "role": "user", "content": text });
		}
		// Responses API: content ad array, `input_image` con data-URL (stringa).
		let mut content: Vec<Value> = Vec::new();
		if !text.is_empty() {
			content.push(serde_json::json!({ "type": "input_text", "text": text }));
		}
		for img in images {
			content.push(serde_json::json!({ "type": "input_image", "image_url": img.data_url() }));
		}
		serde_json::json!({ "role": "user", "content": content })
	}

	/// PDF → parti `input_file` (Responses). Se il `content` è ancora una stringa (nessuna
	/// immagine), lo promuoviamo ad array `input_text` prima di aggiungere i file.
	fn attach_pdfs(&self, msg: &mut Value, pdfs: &[crate::media::DocumentAttachment]) {
		if pdfs.is_empty() {
			return;
		}
		if let Some(text) = msg["content"].as_str() {
			let mut arr: Vec<Value> = Vec::new();
			if !text.is_empty() {
				arr.push(serde_json::json!({ "type": "input_text", "text": text }));
			}
			msg["content"] = Value::Array(arr);
		}
		if let Some(content) = msg["content"].as_array_mut() {
			for d in pdfs {
				content.push(d.openai_input_file());
			}
		}
	}

	fn assistant_message(&self, text: &str) -> Value {
		// Responses API: item `message` con parte `output_text` (stessa forma dell'assistant
		// ricostruito dallo stream, così il replay in `input` resta valido).
		serde_json::json!({
			"type": "message",
			"role": "assistant",
			"content": [{ "type": "output_text", "text": text }]
		})
	}

	fn stream_request(
		&self,
		base: &str,
		key: &str,
		model: &ProviderModel,
		history: &[Value],
	) -> StreamRequest {
		StreamRequest {
			url: format!("{base}/v1/responses"),
			headers: vec![("authorization", format!("Bearer {key}"))],
			body: serde_json::json!({
				"model": model.id,
				"input": history,
				"max_output_tokens": model.max_output_tokens,
				"stream": true,
				"store": false, // stateless: nessuna persistenza server-side dei turni
			}),
		}
	}

	fn new_sink(&self) -> Box<dyn TurnSink> {
		Box::new(OpenAiSink::default())
	}

	/// Responses API: il campo `instructions` (#261).
	fn inject_system(&self, body: &mut Value, text: &str) {
		body["instructions"] = Value::String(text.to_string());
	}

	/// Formato tool Responses API: PIATTO `{type:"function", name, description,
	/// parameters}`. Con i tool chiediamo anche il reasoning cifrato da rimandare tra i
	/// turni (`include:["reasoning.encrypted_content"]`): con `store:false` è l'unico
	/// modo per non prendere un 400 «function_call without required reasoning item».
	fn inject_tools(&self, body: &mut Value, tools: &[crate::agent_tools::ToolSpec]) {
		if tools.is_empty() {
			return;
		}
		let arr: Vec<Value> = tools
			.iter()
			.map(|t| {
				serde_json::json!({
					"type": "function",
					"name": t.name,
					"description": t.description,
					"parameters": t.input_schema,
				})
			})
			.collect();
		body["tools"] = Value::Array(arr);
		body["include"] = serde_json::json!(["reasoning.encrypted_content"]);
	}

	/// Ogni risultato è un item `function_call_output` nell'`input` (identificato dal
	/// `call_id`). Nessun flag d'errore: se il tool è fallito lo marchiamo nel testo.
	fn tool_result_messages(&self, results: &[super::ToolOutcome]) -> Vec<Value> {
		let mut items: Vec<Value> = Vec::new();
		for o in results {
			let text = if o.is_error {
				format!("[error] {}", o.output)
			} else {
				o.output.clone()
			};
			items.push(serde_json::json!({
				"type": "function_call_output",
				"call_id": o.id,
				"output": text,
			}));
			// `vedi`: il `function_call_output` porta solo testo → lo screenshot arriva come
			// messaggio utente `input_image` subito dopo (stessa forma di `user_message` con immagini).
			if let Some(img) = &o.image {
				items.push(serde_json::json!({
					"role": "user",
					"content": [{ "type": "input_image", "image_url": format!("data:image/png;base64,{img}") }]
				}));
			}
		}
		items
	}

	/// Le chiamate tool sono item `function_call` nell'output; `arguments` è STRINGA
	/// JSON, l'id da riecheggiare è `call_id` (non `id`).
	fn extract_tool_calls(&self, assistant: &Value) -> Vec<ToolCall> {
		let Some(items) = assistant.as_array() else {
			return Vec::new();
		};
		items
			.iter()
			.filter(|it| it["type"] == "function_call")
			.map(|it| {
				let args = it["arguments"].as_str().unwrap_or("");
				let input = if args.is_empty() {
					serde_json::json!({})
				} else {
					serde_json::from_str(args).unwrap_or_else(|_| serde_json::json!({}))
				};
				ToolCall {
					id: it["call_id"].as_str().unwrap_or_default().to_string(),
					name: it["name"].as_str().unwrap_or_default().to_string(),
					input,
				}
			})
			.collect()
	}

	/// Il turno assistant è già una LISTA di item dell'`input` (reasoning + message +
	/// function_call): la si distende nella cronologia.
	fn assistant_history_items(&self, assistant: Value) -> Vec<Value> {
		match assistant {
			Value::Array(items) => items,
			other => vec![other],
		}
	}

	fn extract_native_error(&self, body: &str) -> Option<(String, String)> {
		let v: Value = serde_json::from_str(body).ok()?;
		let msg = v["error"]["message"].as_str()?;
		let kind = v["error"]["code"]
			.as_str()
			.or_else(|| v["error"]["type"].as_str())
			.unwrap_or("api_error");
		Some((kind.to_string(), msg.to_string()))
	}
}

/// La versione di un id `gpt-<maggiore>[.<minore>]…`: `gpt-6.3-astra` → (6, 3), `gpt-5` → (5, 0).
fn versione_gpt(id: &str) -> Option<((u32, u32), &str)> {
	let rest = id.strip_prefix("gpt-")?;
	let fine = rest.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(rest.len());
	let (numero, resto) = rest.split_at(fine);
	let mut parti = numero.split('.');
	let maggiore = parti.next()?.parse().ok()?;
	let minore = match parti.next() {
		None => 0,
		Some(m) => m.parse().ok()?,
	};
	if parti.next().is_some() {
		return None;
	}
	Some(((maggiore, minore), resto))
}

fn is_chat_model(id: &str) -> bool {
	// dalla 5 in poi: la serie 6 (`gpt-6.3-astra`, dicembre 2026) e quelle che verranno (RSNNC/reasonance#2)
	let family = versione_gpt(id).is_some_and(|((maggiore, _), _)| maggiore >= 5)
		|| id.starts_with("o3")
		|| id.starts_with("o4");
	const NON_CHAT: [&str; 9] = [
		"embedding",
		"moderation",
		"whisper",
		"tts",
		"dall-e",
		"image",
		"audio",
		"realtime",
		"transcribe",
	];
	family && !NON_CHAT.iter().any(|s| id.contains(s))
}

/// La versione di un modello di punta: `gpt-5`, `gpt-5.5` senza suffissi (-pro/-mini/-nano/-codex), e dalla serie
/// 6 il livello `-astra`, che OpenAI chiama «flagship» (Sol, Terra e Luna sono i livelli più economici; docs dei
/// modelli, letti il 14/12/2026). `None` per tutti gli altri.
fn versione_di_punta(id: &str) -> Option<(u32, u32)> {
	let (versione, resto) = versione_gpt(id)?;
	matches!(resto, "" | "-astra").then_some(versione)
}

/// Ricostruisce il turno assistant per la cronologia catturando l'ARRAY di output
/// dall'evento `response.completed` (autoritativo: contiene reasoning + message +
/// eventuali function_call). Gli item di output sono anche item validi dell'`input`
/// del turno successivo, quindi li rimandiamo tali e quali (così il reasoning cifrato
/// e le function_call vengono replayati come richiede la Responses API stateless).
///
/// I `reasoning` senza `encrypted_content` (cioè quando NON abbiamo chiesto l'include,
/// es. chat senza tool) si SCARTANO: rimandare un reasoning vuoto è inutile e rischia
/// un rifiuto. Con i tool l'include c'è → il reasoning cifrato viene conservato.
#[derive(Default)]
struct OpenAiSink {
	output: Vec<Value>,
	completed: bool,
}

impl TurnSink for OpenAiSink {
	fn push(&mut self, data: &str) {
		let Ok(v) = serde_json::from_str::<Value>(data) else { return };
		if v["type"].as_str() != Some("response.completed") {
			return;
		}
		self.completed = true;
		let Some(items) = v["response"]["output"].as_array() else {
			return;
		};
		for item in items {
			if item["type"] == "reasoning" {
				let has_encrypted = item["encrypted_content"]
					.as_str()
					.is_some_and(|s| !s.is_empty());
				if has_encrypted {
					self.output.push(item.clone());
				}
			} else {
				self.output.push(item.clone());
			}
		}
	}

	fn finish(self: Box<Self>) -> Option<Value> {
		if !self.completed || self.output.is_empty() {
			return None;
		}
		Some(Value::Array(self.output))
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn parse_models_filtra_le_famiglie_chat_ed_esclude_i_non_chat() {
		let body = r#"{"data":[
			{"id":"gpt-5.5","object":"model"},
			{"id":"gpt-5.4-mini","object":"model"},
			{"id":"o3-pro","object":"model"},
			{"id":"gpt-4.1","object":"model"},
			{"id":"text-embedding-3-large","object":"model"},
			{"id":"whisper-1","object":"model"},
			{"id":"gpt-audio-1.5","object":"model"},
			{"id":"omni-moderation-latest","object":"model"}
		]}"#;
		let ids: Vec<String> = OpenAiOps.parse_models(body).into_iter().map(|m| m.id).collect();
		assert!(ids.contains(&"gpt-5.5".to_string()));
		assert!(ids.contains(&"gpt-5.4-mini".to_string()));
		assert!(ids.contains(&"o3-pro".to_string()));
		assert!(!ids.contains(&"gpt-4.1".to_string()), "famiglia deprecata esclusa");
		assert!(!ids.iter().any(|i| i.contains("embedding") || i.contains("whisper")));
		assert!(!ids.iter().any(|i| i.contains("audio") || i.contains("moderation")));
	}

	#[test]
	fn default_model_preferisce_il_flagship_liscio_piu_recente() {
		let body = r#"{"data":[
			{"id":"gpt-5.4"},{"id":"gpt-5.5-pro"},{"id":"gpt-5.5"},{"id":"o3"},{"id":"gpt-5.4-nano"}
		]}"#;
		let models = OpenAiOps.parse_models(body);
		assert_eq!(OpenAiOps.default_model(&models).unwrap().id, "gpt-5.5");
	}

	#[test]
	fn la_serie_6_c_e_e_automatico_sceglie_l_astra_piu_recente() {
		// gli id della serie 6 come li dà OpenAI (dicembre 2026, RSNNC/reasonance#2): prima sparivano tutti dal menu
		let body = r#"{"data":[
			{"id":"gpt-5.5"},{"id":"gpt-6-astra"},{"id":"gpt-6.2-astra"},{"id":"gpt-6.3-astra"},{"id":"gpt-6.2-sol"},
			{"id":"gpt-6.1-terra"},{"id":"gpt-6-luna"},{"id":"gpt-6.10-sol"},{"id":"gpt-4.1"},{"id":"gpt-image-2"}
		]}"#;
		let models = OpenAiOps.parse_models(body);
		let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
		for id in ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna", "gpt-6-astra", "gpt-5.5"] {
			assert!(ids.contains(&id), "{id} manca nel menu");
		}
		assert!(!ids.contains(&"gpt-4.1") && !ids.contains(&"gpt-image-2"));
		// la versione si confronta come numero (6.10 > 6.3), ma Sol non è il modello di punta
		assert_eq!(OpenAiOps.default_model(&models).unwrap().id, "gpt-6.3-astra");
		assert_eq!(versione_gpt("gpt-6.10-sol"), Some(((6, 10), "-sol")));
		assert_eq!(versione_gpt("gpt-image-2"), None);
	}

	#[test]
	fn stream_request_stateless_senza_parametri_vietati() {
		let model = ProviderModel {
			id: "gpt-5.5".into(),
			display_name: "gpt-5.5".into(),
			max_output_tokens: MAX_OUTPUT_TOKENS,
			adaptive: false,
			context_window: 0,
		};
		let history = vec![serde_json::json!({"role":"user","content":"ciao"})];
		let r = OpenAiOps.stream_request("https://x", "sk-proj-abc", &model, &history);
		assert_eq!(r.url, "https://x/v1/responses");
		assert_eq!(r.body["stream"], true);
		assert_eq!(r.body["store"], false, "stateless: mai persistenza server-side");
		assert_eq!(r.body["input"][0]["content"], "ciao");
		assert_eq!(r.body["max_output_tokens"], MAX_OUTPUT_TOKENS);
		assert!(r.body.get("messages").is_none(), "Responses API usa input, non messages");
		assert!(r.body.get("temperature").is_none(), "vietato sui modelli reasoning");
		assert!(r.body.get("reasoning").is_none(), "niente summary in v1 (org Verified)");
		assert!(r.body.get("previous_response_id").is_none(), "stateless");
		assert!(r.headers.iter().any(|(k, v)| *k == "authorization" && v.contains("sk-proj-abc")));
	}

	#[test]
	fn sink_cattura_l_array_di_output_e_scarta_i_reasoning_vuoti() {
		let mut sink = OpenAiSink::default();
		sink.push(r#"{"type":"response.created","response":{"id":"resp_1"}}"#);
		sink.push(r#"{"type":"response.output_text.delta","item_id":"msg_1","delta":"Ciao!"}"#);
		// completed con l'output autoritativo: un reasoning VUOTO (da scartare) + un message.
		sink.push(
			r#"{"type":"response.completed","response":{"usage":{"input_tokens":3,"output_tokens":4},"output":[
				{"type":"reasoning","id":"rs_1","summary":[]},
				{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Ciao!"}]}
			]}}"#,
		);
		let out = Box::new(sink).finish().expect("turno completo");
		let arr = out.as_array().unwrap();
		assert_eq!(arr.len(), 1, "il reasoning senza encrypted_content è scartato");
		assert_eq!(arr[0]["type"], "message");
		assert_eq!(arr[0]["content"][0]["text"], "Ciao!");

		// Turno interrotto (niente response.completed) → None, la cronologia resta pulita.
		let mut broken = OpenAiSink::default();
		broken.push(r#"{"type":"response.output_text.delta","delta":"parzia"}"#);
		assert!(Box::new(broken).finish().is_none());
	}

	#[test]
	fn sink_conserva_reasoning_cifrato_e_function_call() {
		let mut sink = OpenAiSink::default();
		sink.push(
			r#"{"type":"response.completed","response":{"output":[
				{"type":"reasoning","id":"rs_9","encrypted_content":"ENC...","summary":[]},
				{"type":"function_call","id":"fc_1","call_id":"call_1","name":"bash","arguments":"{\"command\":\"ls\"}"}
			]}}"#,
		);
		let out = Box::new(sink).finish().unwrap();
		let arr = out.as_array().unwrap();
		assert_eq!(arr.len(), 2, "reasoning cifrato + function_call conservati per il replay");
		assert_eq!(arr[0]["type"], "reasoning");
		assert_eq!(arr[0]["encrypted_content"], "ENC...");
		assert_eq!(arr[1]["type"], "function_call");
	}

	#[test]
	fn inject_tools_formato_flat_con_include_reasoning() {
		use crate::agent_tools;
		let mut body = serde_json::json!({ "model": "gpt-5.5", "input": [] });
		OpenAiOps.inject_tools(&mut body, &agent_tools::specs());
		let tools = body["tools"].as_array().unwrap();
		assert_eq!(tools[0]["type"], "function", "formato piatto, non annidato");
		assert!(tools[0].get("name").is_some() && tools[0].get("parameters").is_some());
		assert!(tools[0].get("function").is_none(), "NON annidato sotto function");
		assert_eq!(body["include"][0], "reasoning.encrypted_content");
	}

	#[test]
	fn tool_result_ed_extract_usano_il_call_id() {
		// I risultati diventano function_call_output col call_id.
		let msgs = OpenAiOps.tool_result_messages(&[super::super::ToolOutcome {
			id: "call_7".into(),
			output: "42".into(),
			is_error: false,
			image: None,
		}]);
		assert_eq!(msgs[0]["type"], "function_call_output");
		assert_eq!(msgs[0]["call_id"], "call_7");
		assert_eq!(msgs[0]["output"], "42");

		// `vedi`: function_call_output + un messaggio utente input_image con lo screenshot.
		let con_img = OpenAiOps.tool_result_messages(&[super::super::ToolOutcome {
			id: "call_8".into(),
			output: "screenshot".into(),
			is_error: false,
			image: Some("BASE64PNG".into()),
		}]);
		assert_eq!(con_img[1]["role"], "user");
		assert_eq!(con_img[1]["content"][0]["type"], "input_image");
		assert!(con_img[1]["content"][0]["image_url"]
			.as_str()
			.unwrap()
			.contains("BASE64PNG"));

		// L'estrazione legge gli item function_call (arguments = stringa JSON).
		let assistant = serde_json::json!([
			{"type":"message","role":"assistant","content":[]},
			{"type":"function_call","id":"fc_2","call_id":"call_7","name":"write_file","arguments":"{\"path\":\"a.txt\"}"}
		]);
		let calls = OpenAiOps.extract_tool_calls(&assistant);
		assert_eq!(calls.len(), 1);
		assert_eq!(calls[0].id, "call_7", "l'id è il call_id, non fc_*");
		assert_eq!(calls[0].name, "write_file");
		assert_eq!(calls[0].input["path"], "a.txt");

		// Distensione nella cronologia: l'array diventa più item.
		assert_eq!(OpenAiOps.assistant_history_items(assistant).len(), 2);
	}

	#[test]
	fn attach_pdfs_promuove_stringa_e_aggiunge_input_file() {
		// Senza immagini il content è una stringa: attach_pdfs deve promuoverlo ad array.
		let mut msg = OpenAiOps.user_message("ciao", &[]);
		assert!(msg["content"].is_string());
		let pdf = crate::media::DocumentAttachment {
			media_type: "application/pdf".into(),
			data: "X".into(),
			name: "a.pdf".into(),
		};
		OpenAiOps.attach_pdfs(&mut msg, &[pdf]);
		let content = msg["content"].as_array().unwrap();
		assert_eq!(content[0]["type"], "input_text");
		assert_eq!(content[0]["text"], "ciao");
		assert_eq!(content[1]["type"], "input_file");
		assert_eq!(content[1]["filename"], "a.pdf");
	}

	#[test]
	fn extract_native_error_legge_il_formato_openai() {
		let body = r#"{"error":{"message":"Incorrect API key provided: sk-xxx","type":"invalid_request_error","param":null,"code":"invalid_api_key"}}"#;
		let (kind, msg) = OpenAiOps.extract_native_error(body).unwrap();
		assert_eq!(kind, "invalid_api_key");
		assert!(msg.contains("Incorrect API key"));
		assert!(OpenAiOps.extract_native_error("<html>").is_none());
	}
}
