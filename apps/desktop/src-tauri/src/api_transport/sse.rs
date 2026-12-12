//! Pezzi PURI e testabili dello streaming SSE: lo splitter dei chunk di rete in payload
//! `data:` e l'accumulatore che ricostruisce il messaggio assistant per la cronologia.
//! Nessun I/O qui dentro: il client HTTP li alimenta e resta un guscio sottile.

use serde_json::Value;
use std::collections::BTreeMap;

/// Divide i byte grezzi della risposta SSE in payload `data:` completi.
///
/// Formato SSE dell'API: eventi separati da riga vuota, campi `event:`/`data:`;
/// Anthropic emette un solo `data:` per evento, su una riga. Lo splitter è però
/// tollerante: accetta `\r\n`, ignora i campi non-`data`, bufferizza le righe
/// spezzate fra un chunk di rete e l'altro.
#[derive(Default)]
pub struct SseLineSplitter {
	buf: Vec<u8>,
}

impl SseLineSplitter {
	pub fn new() -> Self {
		Self::default()
	}

	/// Aggiunge un chunk di byte e ritorna i payload `data:` completati.
	pub fn push(&mut self, chunk: &[u8]) -> Vec<String> {
		self.buf.extend_from_slice(chunk);
		let mut out = Vec::new();
		// Consuma tutte le righe complete (terminate da '\n'), lasciando l'eventuale coda.
		while let Some(nl) = self.buf.iter().position(|&b| b == b'\n') {
			let line: Vec<u8> = self.buf.drain(..=nl).collect();
			let line = String::from_utf8_lossy(&line);
			let line = line.trim_end_matches(['\n', '\r']);
			if let Some(data) = line.strip_prefix("data:") {
				let data = data.trim_start();
				if !data.is_empty() {
					out.push(data.to_string());
				}
			}
			// `event:` / `id:` / righe vuote / commenti `:` → non ci servono.
		}
		out
	}
}

/// Ricostruisce il messaggio `assistant` di UN turno dai payload SSE, per rimandarlo
/// nella cronologia dei turni successivi (l'API è stateless). I blocchi `thinking`
/// vanno rispediti ESATTAMENTE come ricevuti (testo + firma), pena il rifiuto.
#[derive(Default)]
pub struct TurnAccumulator {
	/// index → blocco in costruzione (BTreeMap: l'ordine dei blocchi va preservato).
	blocks: BTreeMap<u64, Block>,
	done: Vec<Block>,
	/// stop_reason dell'ultimo `message_delta` (es. "end_turn", "refusal").
	pub stop_reason: Option<String>,
	/// true dopo `message_stop`: il turno è completo e la cronologia va aggiornata.
	pub completed: bool,
}

enum Block {
	Text { text: String },
	Thinking { thinking: String, signature: String },
	ToolUse { id: String, name: String, json: String },
}

impl TurnAccumulator {
	pub fn new() -> Self {
		Self::default()
	}

	/// Consuma un payload `data:` (JSON). Ignora ciò che non riconosce: mai panic.
	pub fn push(&mut self, data: &str) {
		let Ok(v) = serde_json::from_str::<Value>(data) else { return };
		match v["type"].as_str() {
			Some("content_block_start") => {
				let idx = v["index"].as_u64().unwrap_or(0);
				let cb = &v["content_block"];
				let block = match cb["type"].as_str() {
					Some("text") => Block::Text { text: String::new() },
					Some("thinking") => {
						Block::Thinking { thinking: String::new(), signature: String::new() }
					}
					Some("tool_use") => Block::ToolUse {
						id: cb["id"].as_str().unwrap_or_default().to_string(),
						name: cb["name"].as_str().unwrap_or_default().to_string(),
						json: String::new(),
					},
					_ => return,
				};
				self.blocks.insert(idx, block);
			}
			Some("content_block_delta") => {
				let idx = v["index"].as_u64().unwrap_or(0);
				let d = &v["delta"];
				let Some(block) = self.blocks.get_mut(&idx) else { return };
				match (d["type"].as_str(), block) {
					(Some("text_delta"), Block::Text { text }) => {
						text.push_str(d["text"].as_str().unwrap_or_default());
					}
					(Some("thinking_delta"), Block::Thinking { thinking, .. }) => {
						thinking.push_str(d["thinking"].as_str().unwrap_or_default());
					}
					(Some("signature_delta"), Block::Thinking { signature, .. }) => {
						signature.push_str(d["signature"].as_str().unwrap_or_default());
					}
					(Some("input_json_delta"), Block::ToolUse { json, .. }) => {
						json.push_str(d["partial_json"].as_str().unwrap_or_default());
					}
					_ => {}
				}
			}
			Some("content_block_stop") => {
				let idx = v["index"].as_u64().unwrap_or(0);
				if let Some(b) = self.blocks.remove(&idx) {
					self.done.push(b);
				}
			}
			Some("message_delta") => {
				if let Some(sr) = v["delta"]["stop_reason"].as_str() {
					self.stop_reason = Some(sr.to_string());
				}
			}
			Some("message_stop") => self.completed = true,
			_ => {}
		}
	}

	/// Il messaggio `assistant` completo da appendere alla cronologia; `None` se il
	/// turno non ha prodotto blocchi (es. rifiuto pre-output) o non è completo.
	pub fn finish(self) -> Option<Value> {
		if !self.completed {
			return None;
		}
		let content: Vec<Value> = self
			.done
			.into_iter()
			.map(|b| match b {
				Block::Text { text } => serde_json::json!({"type": "text", "text": text}),
				Block::Thinking { thinking, signature } => serde_json::json!({
					"type": "thinking", "thinking": thinking, "signature": signature
				}),
				Block::ToolUse { id, name, json } => {
					let input: Value =
						serde_json::from_str(&json).unwrap_or_else(|_| serde_json::json!({}));
					serde_json::json!({
						"type": "tool_use", "id": id, "name": name, "input": input
					})
				}
			})
			.collect();
		if content.is_empty() {
			return None;
		}
		Some(serde_json::json!({"role": "assistant", "content": content}))
	}
}

/// Corpo della richiesta `POST /v1/messages` (streaming). `adaptive` accende il
/// ragionamento adattivo con sommario visibile SOLO sui modelli che lo supportano
/// (dato che arriva da `/v1/models`, non da una lista hardcoded).
pub fn build_request_body(
	model: &str,
	max_tokens: u64,
	adaptive: bool,
	messages: &[Value],
) -> Value {
	let mut body = serde_json::json!({
		"model": model,
		"max_tokens": max_tokens,
		"stream": true,
		"messages": messages,
	});
	if adaptive {
		body["thinking"] = serde_json::json!({"type": "adaptive", "display": "summarized"});
	}
	body
}

/// Riga sintetica nello STESSO formato dell'evento `error` SSE: così gli errori di
/// trasporto (rete giù, HTTP non-2xx) passano dallo stesso parser del frontend.
pub fn synthetic_error(kind: &str, message: &str) -> String {
	serde_json::json!({
		"type": "error",
		"error": { "type": kind, "message": message }
	})
	.to_string()
}

// ── Righe di CONTROLLO del loop agentico (envelope `__reasonance`) ──
// Eventi che NON vengono dal provider ma dal nostro orchestratore (risultato di un
// tool, stato, fine forzata). Il frontend li intercetta PRIMA del parser del
// provider (le righe SSE dei provider non contengono mai `__reasonance`).

/// Risultato di un tool eseguito da noi → evento `tool_result` nel frontend.
pub fn control_tool_result(tool_use_id: &str, output: &str, is_error: bool) -> String {
	serde_json::json!({
		"__reasonance": "tool_result",
		"toolUseId": tool_use_id,
		"output": output,
		"isError": is_error,
	})
	.to_string()
}

/// Messaggio di stato/progresso del loop → evento `status` nel frontend.
pub fn control_status(message: &str) -> String {
	serde_json::json!({ "__reasonance": "status", "message": message }).to_string()
}

/// Fine turno forzata dall'orchestratore (cap iterazioni, niente cartella): serve
/// quando l'ultimo turno del modello si è chiuso con `stop_reason: tool_use` (per
/// cui il parser NON emette `done`) ma il loop non prosegue.
pub fn control_done(status: &str) -> String {
	serde_json::json!({ "__reasonance": "done", "status": status }).to_string()
}

/// Comunica la finestra di contesto del modello (per l'indicatore di riempimento #61):
/// nel trasporto API la finestra non arriva dallo stream del provider, la iniettiamo noi.
pub fn control_context_window(tokens: u64) -> String {
	serde_json::json!({ "__reasonance": "context_window", "contextWindow": tokens }).to_string()
}

#[cfg(test)]
mod tests {
	use super::*;

	// ── SseLineSplitter ──

	#[test]
	fn splitter_estrae_i_data_e_ignora_event_e_righe_vuote() {
		let mut s = SseLineSplitter::new();
		let out = s.push(
			b"event: message_start\ndata: {\"type\":\"message_start\"}\n\nevent: ping\ndata: {\"type\":\"ping\"}\n\n",
		);
		assert_eq!(out, vec![r#"{"type":"message_start"}"#, r#"{"type":"ping"}"#]);
	}

	#[test]
	fn splitter_bufferizza_le_righe_spezzate_fra_chunk() {
		let mut s = SseLineSplitter::new();
		assert!(s.push(b"data: {\"type\":\"mess").is_empty());
		let out = s.push(b"age_stop\"}\n");
		assert_eq!(out, vec![r#"{"type":"message_stop"}"#]);
	}

	#[test]
	fn splitter_tollera_crlf_e_data_senza_spazio() {
		let mut s = SseLineSplitter::new();
		let out = s.push(b"data:{\"a\":1}\r\n\r\n");
		assert_eq!(out, vec![r#"{"a":1}"#]);
	}

	// ── TurnAccumulator ──

	fn feed(acc: &mut TurnAccumulator, lines: &[&str]) {
		for l in lines {
			acc.push(l);
		}
	}

	#[test]
	fn accumulatore_ricostruisce_testo_e_thinking_con_firma() {
		let mut a = TurnAccumulator::new();
		feed(
			&mut a,
			&[
				r#"{"type":"message_start","message":{"id":"m1"}}"#,
				r#"{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}"#,
				r#"{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Rifletto"}}"#,
				r#"{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"SIG"}}"#,
				r#"{"type":"content_block_stop","index":0}"#,
				r#"{"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}"#,
				r#"{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Ciao"}}"#,
				r#"{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"!"}}"#,
				r#"{"type":"content_block_stop","index":1}"#,
				r#"{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":9}}"#,
				r#"{"type":"message_stop"}"#,
			],
		);
		assert_eq!(a.stop_reason.as_deref(), Some("end_turn"));
		let msg = a.finish().expect("turno completo");
		assert_eq!(msg["role"], "assistant");
		let content = msg["content"].as_array().unwrap();
		// L'ordine dei blocchi è preservato: prima thinking (con firma INTATTA), poi testo.
		assert_eq!(content[0]["type"], "thinking");
		assert_eq!(content[0]["thinking"], "Rifletto");
		assert_eq!(content[0]["signature"], "SIG");
		assert_eq!(content[1]["type"], "text");
		assert_eq!(content[1]["text"], "Ciao!");
	}

	#[test]
	fn accumulatore_turno_interrotto_o_vuoto_non_produce_messaggio() {
		// Interrotto: niente message_stop → None (la cronologia NON va sporcata).
		let mut a = TurnAccumulator::new();
		feed(
			&mut a,
			&[
				r#"{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}"#,
				r#"{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"parzia"}}"#,
			],
		);
		assert!(a.finish().is_none());

		// Completo ma senza blocchi (rifiuto pre-output) → None.
		let mut b = TurnAccumulator::new();
		feed(&mut b, &[r#"{"type":"message_stop"}"#]);
		assert!(b.finish().is_none());
	}

	#[test]
	fn accumulatore_tool_use_con_input_json() {
		let mut a = TurnAccumulator::new();
		feed(
			&mut a,
			&[
				r#"{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"bash"}}"#,
				r#"{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"command\":\"ls\"}"}}"#,
				r#"{"type":"content_block_stop","index":0}"#,
				r#"{"type":"message_stop"}"#,
			],
		);
		let msg = a.finish().unwrap();
		assert_eq!(msg["content"][0]["input"]["command"], "ls");
	}

	#[test]
	fn accumulatore_ignora_payload_malformati_senza_panicare() {
		let mut a = TurnAccumulator::new();
		a.push("non-json");
		a.push(r#"{"type":"content_block_delta","index":9,"delta":{"type":"text_delta","text":"orfano"}}"#);
		a.push(r#"{"type":"message_stop"}"#);
		assert!(a.finish().is_none());
	}

	// ── build_request_body ──

	#[test]
	fn request_body_streaming_con_e_senza_adaptive() {
		let history = vec![serde_json::json!({"role":"user","content":[{"type":"text","text":"ciao"}]})];
		let with = build_request_body("claude-opus-4-8", 64000, true, &history);
		assert_eq!(with["stream"], true);
		assert_eq!(with["model"], "claude-opus-4-8");
		assert_eq!(with["thinking"]["type"], "adaptive");
		assert_eq!(with["thinking"]["display"], "summarized");
		assert_eq!(with["messages"][0]["role"], "user");
		// Niente parametri di sampling: temperature/top_p sono RIFIUTATI dai modelli recenti.
		assert!(with.get("temperature").is_none());

		let without = build_request_body("claude-haiku-4-5", 32000, false, &history);
		assert!(without.get("thinking").is_none(), "niente thinking sui modelli senza adaptive");
	}

	#[test]
	fn synthetic_error_ha_la_stessa_forma_dell_evento_sse() {
		let line = synthetic_error("network_error", "rete non raggiungibile");
		let v: Value = serde_json::from_str(&line).unwrap();
		assert_eq!(v["type"], "error");
		assert_eq!(v["error"]["type"], "network_error");
		assert_eq!(v["error"]["message"], "rete non raggiungibile");
	}
}
