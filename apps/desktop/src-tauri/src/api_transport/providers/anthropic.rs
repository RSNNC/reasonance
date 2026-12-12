//! Provider Anthropic: Messages API (`/v1/messages`, SSE) + `/v1/models`.
//! La logica di parsing/accumulo vive in `sse.rs` (nata con la Fetta A).

use serde_json::Value;

use super::{ProviderOps, StreamRequest, ToolCall, TurnSink};
use crate::api_transport::key::{parse_models_json, request_max_tokens, ProviderModel};
use crate::api_transport::sse::{build_request_body, TurnAccumulator};

/// Versione API richiesta dall'endpoint (header obbligatorio).
pub const ANTHROPIC_VERSION: &str = "2023-06-01";

pub struct AnthropicOps;

impl ProviderOps for AnthropicOps {
	fn models_request(&self, base: &str, key: &str) -> (String, Vec<(&'static str, String)>) {
		(
			format!("{base}/v1/models?limit=100"),
			vec![("x-api-key", key.to_string()), ("anthropic-version", ANTHROPIC_VERSION.into())],
		)
	}

	fn parse_models(&self, body: &str) -> Vec<ProviderModel> {
		parse_models_json(body)
	}

	/// "Automatico" = il primo Opus (la lista API è ordinata dal più recente),
	/// altrimenti il primo modello.
	fn default_model<'a>(&self, models: &'a [ProviderModel]) -> Option<&'a ProviderModel> {
		models.iter().find(|m| m.id.starts_with("claude-opus")).or_else(|| models.first())
	}

	fn user_message(&self, text: &str, images: &[crate::media::ImageAttachment]) -> Value {
		let mut content: Vec<Value> = Vec::new();
		if !text.is_empty() {
			content.push(serde_json::json!({ "type": "text", "text": text }));
		}
		for img in images {
			content.push(img.anthropic_block());
		}
		serde_json::json!({ "role": "user", "content": content })
	}

	/// PDF → blocchi `document` nel `content` (array già garantito da `user_message`).
	fn attach_pdfs(&self, msg: &mut Value, pdfs: &[crate::media::DocumentAttachment]) {
		if let Some(content) = msg["content"].as_array_mut() {
			for d in pdfs {
				content.push(d.anthropic_doc_block());
			}
		}
	}

	fn assistant_message(&self, text: &str) -> Value {
		serde_json::json!({ "role": "assistant", "content": [{ "type": "text", "text": text }] })
	}

	fn stream_request(
		&self,
		base: &str,
		key: &str,
		model: &ProviderModel,
		history: &[Value],
	) -> StreamRequest {
		StreamRequest {
			url: format!("{base}/v1/messages"),
			headers: vec![
				("x-api-key", key.to_string()),
				("anthropic-version", ANTHROPIC_VERSION.into()),
			],
			body: build_request_body(&model.id, request_max_tokens(model), model.adaptive, history),
		}
	}

	fn new_sink(&self) -> Box<dyn TurnSink> {
		Box::new(TurnAccumulator::new())
	}

	/// Messages API: il campo `system` di primo livello (#261).
	fn inject_system(&self, body: &mut Value, text: &str) {
		body["system"] = Value::String(text.to_string());
	}

	/// Formato tool Anthropic: `{name, description, input_schema}`. Lo schema neutro
	/// dei nostri tool coincide già con `input_schema` → mappatura diretta.
	fn inject_tools(&self, body: &mut Value, tools: &[crate::agent_tools::ToolSpec]) {
		if tools.is_empty() {
			return;
		}
		let arr: Vec<Value> = tools
			.iter()
			.map(|t| {
				serde_json::json!({
					"name": t.name,
					"description": t.description,
					"input_schema": t.input_schema,
				})
			})
			.collect();
		body["tools"] = Value::Array(arr);
	}

	/// I risultati tornano in UN solo messaggio `user` con un blocco `tool_result`
	/// per ciascuno (Anthropic li vuole raggruppati, non uno per messaggio).
	fn tool_result_messages(&self, results: &[super::ToolOutcome]) -> Vec<Value> {
		let blocks: Vec<Value> = results
			.iter()
			.map(|o| {
				// Con immagine (`vedi`): il `content` del tool_result è un ARRAY testo+immagine —
				// Anthropic lo prevede, e il modello vede lo screenshot nello stesso blocco.
				let content = match &o.image {
					Some(img) => serde_json::json!([
						{ "type": "text", "text": o.output },
						super::anthropic_image(img),
					]),
					None => Value::String(o.output.clone()),
				};
				let mut b = serde_json::json!({
					"type": "tool_result",
					"tool_use_id": o.id,
					"content": content,
				});
				if o.is_error {
					b["is_error"] = Value::Bool(true);
				}
				b
			})
			.collect();
		vec![serde_json::json!({ "role": "user", "content": blocks })]
	}

	/// Blocchi `tool_use` dentro `content` (id/name/input già in chiaro).
	fn extract_tool_calls(&self, assistant: &Value) -> Vec<ToolCall> {
		let Some(blocks) = assistant["content"].as_array() else {
			return Vec::new();
		};
		blocks
			.iter()
			.filter(|b| b["type"] == "tool_use")
			.map(|b| ToolCall {
				id: b["id"].as_str().unwrap_or_default().to_string(),
				name: b["name"].as_str().unwrap_or_default().to_string(),
				input: b["input"].clone(),
			})
			.collect()
	}

	fn extract_native_error(&self, body: &str) -> Option<(String, String)> {
		let v: Value = serde_json::from_str(body).ok()?;
		if v["type"] != "error" {
			return None;
		}
		let msg = v["error"]["message"].as_str()?;
		let kind = v["error"]["type"].as_str().unwrap_or("api_error");
		Some((kind.to_string(), msg.to_string()))
	}
}

impl TurnSink for TurnAccumulator {
	fn push(&mut self, data: &str) {
		TurnAccumulator::push(self, data);
	}

	fn finish(self: Box<Self>) -> Option<Value> {
		TurnAccumulator::finish(*self)
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::media::DocumentAttachment;

	#[test]
	fn tool_result_di_vedi_porta_l_immagine_nel_content() {
		// Senza immagine: content = stringa (comportamento storico).
		let solo_testo = AnthropicOps.tool_result_messages(&[super::super::ToolOutcome {
			id: "t1".into(),
			output: "fatto".into(),
			is_error: false,
			image: None,
		}]);
		assert_eq!(solo_testo[0]["content"][0]["content"], "fatto");

		// Con immagine (`vedi`): content = array testo + blocco image base64.
		let con_img = AnthropicOps.tool_result_messages(&[super::super::ToolOutcome {
			id: "t2".into(),
			output: "screenshot".into(),
			is_error: false,
			image: Some("BASE64PNG".into()),
		}]);
		let blocco = &con_img[0]["content"][0]["content"];
		assert_eq!(blocco[0]["type"], "text");
		assert_eq!(blocco[1]["type"], "image");
		assert_eq!(blocco[1]["source"]["data"], "BASE64PNG");
		assert_eq!(blocco[1]["source"]["media_type"], "image/png");
	}

	#[test]
	fn attach_pdfs_aggiunge_blocchi_document_al_content() {
		let mut msg = AnthropicOps.user_message("ciao", &[]);
		let pdf = DocumentAttachment {
			media_type: "application/pdf".into(),
			data: "X".into(),
			name: "spec.pdf".into(),
		};
		AnthropicOps.attach_pdfs(&mut msg, &[pdf]);
		let content = msg["content"].as_array().unwrap();
		assert_eq!(content[0]["type"], "text");
		assert_eq!(content[1]["type"], "document");
		assert_eq!(content[1]["source"]["media_type"], "application/pdf");
		assert_eq!(content[1]["title"], "spec.pdf");
	}
}
