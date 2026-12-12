//! Contratto per-provider del trasporto API-diretta: ogni provider sa costruire le
//! proprie richieste (URL, header, corpo), interpretare la lista modelli e
//! ricostruire il turno assistant dallo streaming per la cronologia. Il nucleo
//! (`session.rs`) resta identico per tutti.

use crate::parola;
use serde_json::Value;

use super::key::ProviderModel;
use super::sse::synthetic_error;
use super::ProviderKind;

pub mod anthropic;
pub mod google;
pub mod openai;
pub mod openai_compat;

/// Una richiesta di streaming pronta da spedire.
pub struct StreamRequest {
	pub url: String,
	pub headers: Vec<(&'static str, String)>,
	pub body: Value,
}

/// Una chiamata tool richiesta dal modello, estratta dal messaggio assistant
/// ricostruito. La forma del messaggio assistant differisce per provider (Anthropic:
/// blocchi `tool_use` in `content`; Chat Completions: `tool_calls` con `arguments`
/// come stringa JSON) → l'estrazione è un metodo del provider.
pub struct ToolCall {
	pub id: String,
	pub name: String,
	pub input: Value,
}

/// L'esito di un tool da riportare al modello. `id` è il tool_use_id/call_id (per Gemini è il
/// NOME, che non ha call_id). `image` (base64 PNG) è presente solo per `vedi` (#249): il modello
/// deve VEDERLO, così ogni provider lo consegna nel proprio formato multimodale.
pub struct ToolOutcome {
	pub id: String,
	pub output: String,
	pub is_error: bool,
	pub image: Option<String>,
}

/// Blocco immagine `image` di Anthropic da un PNG base64 (stesso schema di `ImageAttachment`).
pub(crate) fn anthropic_image(png_base64: &str) -> Value {
	serde_json::json!({
		"type": "image",
		"source": { "type": "base64", "media_type": "image/png", "data": png_base64 }
	})
}

/// Ricostruisce il messaggio assistant di UN turno dai payload dello streaming
/// (per la cronologia). Un'implementazione per provider.
pub trait TurnSink: Send {
	fn push(&mut self, data: &str);
	/// `Some(messaggio)` solo se il turno è arrivato a completamento con contenuto.
	fn finish(self: Box<Self>) -> Option<Value>;
}

pub trait ProviderOps: Send + Sync {
	/// Richiesta della lista modelli (= validazione chiave): URL + header.
	fn models_request(&self, base: &str, key: &str) -> (String, Vec<(&'static str, String)>);
	/// Richiesta di SOLA validazione chiave, per i provider dove la lista modelli
	/// non è autenticata (OpenRouter: `/models` risponde 200 anche senza chiave).
	fn validate_request(
		&self,
		_base: &str,
		_key: &str,
	) -> Option<(String, Vec<(&'static str, String)>)> {
		None
	}
	/// Riga sintetica da iniettare a fine stream pulito, per i provider che non
	/// garantiscono un terminatore (Cerebras non documenta `[DONE]`). I parser
	/// sono idempotenti: un doppio terminatore non produce eventi.
	fn end_of_stream_line(&self) -> Option<&'static str> {
		None
	}
	fn parse_models(&self, body: &str) -> Vec<ProviderModel>;
	/// Il modello per "automatico". Default: il primo della lista.
	fn default_model<'a>(&self, models: &'a [ProviderModel]) -> Option<&'a ProviderModel> {
		models.first()
	}
	/// Il messaggio utente nel formato-cronologia del provider (testo + eventuali immagini · #58).
	fn user_message(&self, text: &str, images: &[crate::media::ImageAttachment]) -> Value;

	/// Inserisce nel messaggio utente `msg` i documenti PDF come blocco NATIVO del provider
	/// (#58). Default: no-op — i compatibili (Chat Completions) non prendono i PDF e il
	/// composer li rifiuta a monte; solo Anthropic/Google/OpenAI fanno override.
	fn attach_pdfs(&self, _msg: &mut Value, _pdfs: &[crate::media::DocumentAttachment]) {}

	/// Un messaggio assistant di SOLO testo nel formato-cronologia del provider, per
	/// re-iniettare la storia di una chat ripresa dopo un riavvio (#195). La cronologia
	/// ricostruita è testo↔testo: i turni con tool/thinking si riducono al loro testo
	/// visibile (niente replay di firme/reasoning, che non round-trippano fra i provider).
	/// Default: stile Chat Completions (usato dai compatibili).
	fn assistant_message(&self, text: &str) -> Value {
		serde_json::json!({ "role": "assistant", "content": text })
	}
	/// La richiesta streaming per un turno, data la cronologia completa.
	fn stream_request(
		&self,
		base: &str,
		key: &str,
		model: &ProviderModel,
		history: &[Value],
	) -> StreamRequest;
	fn new_sink(&self) -> Box<dyn TurnSink>;

	/// Mette le istruzioni di Reasonance (#261) nel campo di sistema del provider. Senza default: un provider nuovo
	/// deve dire dove vanno, invece di lasciare il modello senza sapere dove lavora.
	fn inject_system(&self, body: &mut Value, text: &str);

	/// Inietta i tool agentici nel body della richiesta, nel formato del provider.
	/// Default: no-op → il provider resta in chat pura (il loop agentico arriva
	/// provider per provider; Anthropic è il primo). Se non si iniettano tool il
	/// modello non può chiamarli e il turno resta singolo, come nella Fetta A.
	fn inject_tools(&self, _body: &mut Value, _tools: &[crate::agent_tools::ToolSpec]) {}

	/// I messaggi di cronologia che riportano al modello i risultati dei tool, nel
	/// formato del provider (Anthropic: UN user message con blocchi `tool_result`;
	/// Chat Completions: messaggi `role:"tool"` separati). Default: vuoto (provider senza loop).
	fn tool_result_messages(&self, _results: &[ToolOutcome]) -> Vec<Value> {
		Vec::new()
	}

	/// Estrae le chiamate tool dal messaggio assistant ricostruito, nel formato del
	/// provider. Vuoto = nessun tool (fine naturale del giro). Default: vuoto.
	fn extract_tool_calls(&self, _assistant: &Value) -> Vec<ToolCall> {
		Vec::new()
	}

	/// Come il messaggio assistant ricostruito entra nella cronologia. Default: UN
	/// solo elemento. OpenAI (Responses API) ne produce PIÙ — reasoning, message e
	/// function_call sono item separati dell'`input` — quindi li distende.
	fn assistant_history_items(&self, assistant: Value) -> Vec<Value> {
		vec![assistant]
	}

	/// Messaggio d'errore per la VALIDAZIONE chiave (lista modelli) non riuscita.
	/// Default per gli status comuni; i provider con codici particolari fanno override.
	fn models_error(&self, status: u16, _body: &str) -> String {
		match status {
			401 => parola!("rust_api_chiave_non_valida"),
			403 => parola!("rust_api_chiave_senza_permessi"),
			429 => parola!("rust_api_troppe_richieste"),
			s => parola!("rust_api_errore_provider", status = s),
		}
	}

	/// Riga sintetica per un errore HTTP del TURNO (non-2xx prima dello stream).
	/// Estrae il messaggio nativo del provider quando possibile; la forma emessa è
	/// SEMPRE quella dell'evento `error` stile-Anthropic, che ogni parser TS capisce.
	fn http_error_line(&self, status: u16, body: &str) -> String {
		if let Some((kind, msg)) = self.extract_native_error(body) {
			return synthetic_error(&kind, &msg);
		}
		let (kind, msg) = default_status_error(status);
		synthetic_error(kind, &msg)
	}

	/// (tipo, messaggio) dall'error-body nativo del provider, se riconoscibile.
	fn extract_native_error(&self, _body: &str) -> Option<(String, String)> {
		None
	}
}

/// Mappa uno status HTTP in (tipo, messaggio) amichevoli, uguale per tutti.
pub fn default_status_error(status: u16) -> (&'static str, String) {
	match status {
		401 => ("authentication_error", parola!("rust_api_chiave_non_valida")),
		403 => ("permission_error", parola!("rust_api_chiave_senza_permessi")),
		429 => ("rate_limit_error", parola!("rust_api_limite_richieste")),
		500..=599 => ("api_error", parola!("rust_api_problema_temporaneo")),
		s => ("api_error", parola!("rust_api_errore_provider", status = s)),
	}
}

/// Le operazioni del provider (statiche: nessuno stato per-istanza).
pub fn ops(kind: ProviderKind) -> &'static dyn ProviderOps {
	match kind {
		ProviderKind::Anthropic => &anthropic::AnthropicOps,
		ProviderKind::OpenAi => &openai::OpenAiOps,
		ProviderKind::Google => &google::GoogleOps,
		ProviderKind::Cerebras => &presets::CEREBRAS_OPS,
		ProviderKind::Groq => &presets::GROQ_OPS,
		ProviderKind::OpenRouter => &presets::OPENROUTER_OPS,
		ProviderKind::Moonshot => &presets::MOONSHOT_OPS,
		ProviderKind::Qwen => &presets::QWEN_OPS,
		ProviderKind::Zhipu => &presets::ZHIPU_OPS,
		ProviderKind::Lumo => &presets::LUMO_OPS,
		ProviderKind::Custom => &presets::CUSTOM_OPS,
	}
}

/// Preset dei provider OpenAI-compatibili — valori dalla ricerca 2026-07-03, con
/// gli errori chiave-invalida VERIFICATI DAL VIVO su ogni endpoint. `include_usage`
/// è true solo dove il supporto è confermato (altrove rischierebbe un 400 a turno).
pub mod presets {
	use super::openai_compat::{CompatOps, CompatPreset};

	// Cerebras: usage automatica nell'ultimo chunk (niente stream_options); [DONE]
	// NON documentato → ci pensa end_of_stream_line; errore 401 TOP-LEVEL non annidato.
	static CEREBRAS: CompatPreset = CompatPreset {
		extra_headers: &[],
		non_chat: &[],
		default_prefs: &["gpt-oss-120b", "gpt-oss"],
		include_usage: false,
		fallback_models: &["gpt-oss-120b", "zai-glm-4.7", "qwen-3-235b-a22b-instruct-2507"],
		keep_reasoning_in_history: false,
		validate_path: None,
	};
	pub static CEREBRAS_OPS: CompatOps = CompatOps { preset: &CEREBRAS };

	// Groq: stream_options documentato + campo usage nei chunk SDK → include_usage ok.
	static GROQ: CompatPreset = CompatPreset {
		extra_headers: &[],
		non_chat: &["whisper", "tts", "guard", "embedding", "transcribe"],
		default_prefs: &["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "llama"],
		include_usage: true,
		fallback_models: &[],
		keep_reasoning_in_history: false,
		validate_path: None,
	};
	pub static GROQ_OPS: CompatOps = CompatOps { preset: &GROQ };

	// OpenRouter: /models è PUBBLICO → la chiave si valida su GET /key (vedi
	// validate_request); header di attribuzione raccomandato (X-OpenRouter-Title,
	// il vecchio X-Title resta accettato); parametri non supportati droppati in
	// silenzio → include_usage sicuro.
	static OPENROUTER: CompatPreset = CompatPreset {
		extra_headers: &[("x-openrouter-title", "Reasonance")],
		non_chat: &[],
		default_prefs: &["anthropic/claude-sonnet-5", "openai/gpt-5"],
		include_usage: true,
		fallback_models: &[],
		keep_reasoning_in_history: false,
		validate_path: Some("/key"),
	};
	pub static OPENROUTER_OPS: CompatOps = CompatOps { preset: &OPENROUTER };

	// Kimi/Moonshot: include_usage confermato; il reasoning_content va RIMANDATO
	// nella cronologia (obbligatorio per kimi-k2.7-code, innocuo per gli altri).
	static MOONSHOT: CompatPreset = CompatPreset {
		extra_headers: &[],
		non_chat: &["vision"],
		default_prefs: &["kimi-k2.6", "kimi-k2.5", "kimi"],
		include_usage: true,
		fallback_models: &["kimi-k2.6", "kimi-k2.5", "moonshot-v1-auto"],
		keep_reasoning_in_history: true,
		validate_path: None,
	};
	pub static MOONSHOT_OPS: CompatOps = CompatOps { preset: &MOONSHOT };

	// Qwen/DashScope (endpoint internazionale, Singapore): /models in compatible-mode
	// non garantito → fallback; include_usage non verificato → off finché non provato
	// con chiave reale.
	static QWEN: CompatPreset = CompatPreset {
		extra_headers: &[],
		non_chat: &["embedding", "tts", "asr", "ocr", "rerank", "wan"],
		default_prefs: &["qwen-plus", "qwen3-max", "qwen"],
		include_usage: false,
		fallback_models: &["qwen-plus", "qwen3-max", "qwen-flash", "qwen-turbo"],
		keep_reasoning_in_history: false,
		validate_path: None,
	};
	pub static QWEN_OPS: CompatOps = CompatOps { preset: &QWEN };

	// GLM/Zhipu (api.z.ai internazionale): /models non documentato → fallback dai
	// modelli dell'enum ufficiale; errori {"error":{code,message}} senza `type`
	// (gestiti dal parser generico); include_usage non verificato → off.
	static ZHIPU: CompatPreset = CompatPreset {
		extra_headers: &[],
		non_chat: &["embedding", "cogview", "cogvideo"],
		default_prefs: &["glm-4.6", "glm-5", "glm"],
		include_usage: false,
		fallback_models: &["glm-4.6", "glm-5.2", "glm-5", "glm-4.7", "glm-4.7-flash", "glm-4.5-flash"],
		keep_reasoning_in_history: false,
		validate_path: None,
	};
	pub static ZHIPU_OPS: CompatOps = CompatOps { preset: &ZHIPU };

	// Lumo di Proton (API ufficiale dal 10/12/2026, developer.proton.me/lumo-api): Chat Completions con
	// strumenti e streaming, Bearer; `GET /models` dice `archived`, `capabilities` e `max_context_length`
	// (letti per tutti in `parse_models_inner`). Modelli `lumo-lite` e `lumo-max`: l'automatico è Lite, il
	// più economico (Max costa sei volte tanto); `stream_options` non è documentato → include_usage off.
	static LUMO: CompatPreset = CompatPreset {
		extra_headers: &[],
		non_chat: &[],
		default_prefs: &["lumo-lite", "lumo-max"],
		include_usage: false,
		fallback_models: &["lumo-lite", "lumo-max"],
		keep_reasoning_in_history: false,
		validate_path: None,
	};
	pub static LUMO_OPS: CompatOps = CompatOps { preset: &LUMO };

	/// Endpoint personalizzato: nessuna ipotesi oltre al protocollo.
	static CUSTOM: CompatPreset = CompatPreset {
		extra_headers: &[],
		non_chat: &[],
		default_prefs: &[],
		include_usage: false,
		fallback_models: &[],
		keep_reasoning_in_history: false,
		validate_path: None,
	};
	pub static CUSTOM_OPS: CompatOps = CompatOps { preset: &CUSTOM };
}

#[cfg(test)]
mod prove_istruzioni {
	use super::*;
	use crate::api_transport::ProviderKind as K;

	/// Il testo di sistema di una richiesta, dove ciascun provider lo tiene.
	fn sistema(kind: K, body: &Value) -> Option<String> {
		let v = match kind {
			K::Anthropic => body.get("system")?.clone(),
			K::OpenAi => body.get("instructions")?.clone(),
			K::Google => body.pointer("/systemInstruction/parts/0/text")?.clone(),
			_ => {
				let primo = body.pointer("/messages/0")?;
				if primo.get("role")?.as_str()? != "system" {
					return None;
				}
				primo.get("content")?.clone()
			}
		};
		v.as_str().map(str::to_string)
	}

	#[test]
	fn ogni_provider_mette_le_istruzioni_nel_suo_campo_di_sistema() {
		let modello = crate::api_transport::key::ProviderModel {
			id: "m".into(),
			display_name: "m".into(),
			max_output_tokens: 1000,
			adaptive: false,
			context_window: 0,
		};
		let storia = vec![serde_json::json!({ "role": "user", "content": "ciao" })];
		for kind in K::ALL {
			let p = ops(kind);
			let mut r = p.stream_request("https://x", "k", &modello, &storia);
			assert_eq!(sistema(kind, &r.body), None, "{kind:?}: niente istruzioni prima");
			p.inject_system(&mut r.body, "Working inside Reasonance.");
			assert_eq!(sistema(kind, &r.body).as_deref(), Some("Working inside Reasonance."), "{kind:?}");
		}
	}
}
