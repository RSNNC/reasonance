//! Chiavi API dei provider: salvataggio nel keychain di sistema (una entry per
//! provider) + validazione via lista modelli (endpoint di metadati: zero token).
//! La lista che ritorna fa doppio servizio: conferma che la chiave è valida E
//! alimenta il selettore modello (FR2.11) con gli ID reali di quell'account.

use crate::parola;
use serde::Serialize;

use super::providers::ops;
use super::ProviderKind;

/// Servizio del portachiavi di sistema. Viveva in `auth.rs` (uscito con il deploy, #294): le chiavi
/// API dei provider NON c'entrano con l'account del deploy e restano.
pub(crate) const KEYCHAIN_SERVICE: &str = "com.reasonance.app";

/// Un modello disponibile per l'account (dal vivo, dalla lista modelli del provider).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModel {
	pub id: String,
	pub display_name: String,
	/// Tetto di output del modello (token).
	pub max_output_tokens: u64,
	/// true se il modello supporta il ragionamento adattivo/esteso del suo provider.
	pub adaptive: bool,
	/// Finestra di contesto (token). 0 = ignota (il provider non la espone). Per l'indicatore #61.
	pub context_window: u64,
}

/// Finestra di contesto Anthropic per famiglia: 1M per i modelli a contesto esteso (id con
/// "1m"), 200k per gli altri Claude attuali — il `GET /v1/models` non espone questo dato.
fn anthropic_context_window(id: &str) -> u64 {
	if id.to_ascii_lowercase().contains("1m") {
		1_000_000
	} else {
		200_000
	}
}

/// Estrae i modelli dalla risposta JSON di `GET /v1/models` di ANTHROPIC. Parsing
/// difensivo: campi mancanti → default prudenti, mai panic (l'API può evolvere).
pub fn parse_models_json(body: &str) -> Vec<ProviderModel> {
	let Ok(v) = serde_json::from_str::<serde_json::Value>(body) else {
		return Vec::new();
	};
	let Some(data) = v["data"].as_array() else {
		return Vec::new();
	};
	data.iter()
		.filter_map(|m| {
			let id = m["id"].as_str()?.to_string();
			let display_name = m["display_name"].as_str().unwrap_or(&id).to_string();
			// Prudente: se il campo manca, 32k è un tetto sicuro per ogni modello attuale.
			let max_output_tokens = m["max_tokens"].as_u64().unwrap_or(32_000);
			let adaptive = m["capabilities"]["thinking"]["types"]["adaptive"]["supported"]
				.as_bool()
				.unwrap_or(false);
			let context_window = anthropic_context_window(&id);
			Some(ProviderModel { id, display_name, max_output_tokens, adaptive, context_window })
		})
		.collect()
}

/// `max_tokens` per la richiesta: generoso (siamo in streaming) ma entro il tetto del modello.
pub fn request_max_tokens(model: &ProviderModel) -> u64 {
	model.max_output_tokens.min(64_000)
}

// ── Keychain (stesso servizio/pattern di auth.rs; la chiave NON transita mai in chiaro
//    verso il frontend dopo il salvataggio) ──
//
// Per `Custom` la entry contiene un JSON `{"baseUrl": "...", "key": "..."}`: così anche
// la base URL vive nel backend e il frontend non fornisce MAI endpoint a runtime
// (una webview compromessa non può redirigere la chiave verso un server ostile).

fn keychain_read_raw(kind: ProviderKind) -> Result<Option<String>, String> {
	let entry = keyring::Entry::new(KEYCHAIN_SERVICE, kind.key_entry())
		.map_err(|e| e.to_string())?;
	match entry.get_password() {
		Ok(v) => Ok(Some(v)),
		Err(keyring::Error::NoEntry) => Ok(None),
		Err(e) => Err(e.to_string()),
	}
}

/// La chiave API del provider (per Custom: estratta dal JSON della entry).
pub fn keychain_read_key(kind: ProviderKind) -> Result<Option<String>, String> {
	let Some(raw) = keychain_read_raw(kind)? else {
		return Ok(None);
	};
	if kind != ProviderKind::Custom {
		return Ok(Some(raw));
	}
	let v: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
	Ok(v["key"].as_str().map(String::from))
}

/// La base URL dell'endpoint personalizzato (non segreta, ma custodita col resto).
pub fn custom_base_url() -> Result<Option<String>, String> {
	let Some(raw) = keychain_read_raw(ProviderKind::Custom)? else {
		return Ok(None);
	};
	let v: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
	Ok(v["baseUrl"].as_str().map(String::from))
}

/// Valida e normalizza una base URL utente: solo http(s), niente slash finale.
fn normalize_base_url(raw: &str) -> Result<String, String> {
	let base = raw.trim().trim_end_matches('/').to_string();
	if !(base.starts_with("https://") || base.starts_with("http://")) {
		return Err(parola!("rust_api_endpoint_https"));
	}
	if base.len() < 12 {
		return Err(parola!("rust_api_endpoint_incompleto"));
	}
	Ok(base)
}

pub fn keychain_write_key(kind: ProviderKind, key: &str) -> Result<(), String> {
	let entry = keyring::Entry::new(KEYCHAIN_SERVICE, kind.key_entry())
		.map_err(|e| e.to_string())?;
	entry.set_password(key).map_err(|e| e.to_string())
}

pub fn keychain_delete_key(kind: ProviderKind) -> Result<(), String> {
	let entry = keyring::Entry::new(KEYCHAIN_SERVICE, kind.key_entry())
		.map_err(|e| e.to_string())?;
	match entry.delete_credential() {
		Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
		Err(e) => Err(e.to_string()),
	}
}

// ── HTTP: lista modelli (= anche validazione chiave: metadati, zero token) ──

/// Lista modelli del provider con la chiave data. 2xx → modelli; errore → messaggio
/// amichevole (interpretato dal provider: alcuni segnalano la chiave invalida con
/// status non-401).
pub(crate) async fn fetch_models(
	http: &reqwest::Client,
	kind: ProviderKind,
	base_url: &str,
	api_key: &str,
) -> Result<Vec<ProviderModel>, String> {
	let provider = ops(kind);

	// Dove la lista modelli NON è autenticata (OpenRouter), la chiave si valida
	// con una richiesta dedicata: senza questo passo una chiave sbagliata
	// sembrerebbe "valida" solo perché la lista è pubblica.
	if let Some((url, headers)) = provider.validate_request(base_url, api_key) {
		let mut req = http.get(url);
		for (name, value) in headers {
			req = req.header(name, value);
		}
		let resp = req
			.send()
			.await
			.map_err(|e| parola!("rust_api_provider_non_raggiungibile", e = e))?;
		let status = resp.status().as_u16();
		if !(200..300).contains(&status) {
			let body = resp.text().await.unwrap_or_default();
			return Err(provider.models_error(status, &body));
		}
	}

	let (url, headers) = provider.models_request(base_url, api_key);
	let mut req = http.get(url);
	for (name, value) in headers {
		req = req.header(name, value);
	}
	let resp = req
		.send()
		.await
		.map_err(|e| parola!("rust_api_provider_non_raggiungibile", e = e))?;

	let status = resp.status().as_u16();
	let body = resp.text().await.map_err(|e| e.to_string())?;
	if !(200..300).contains(&status) {
		return Err(provider.models_error(status, &body));
	}
	let models = provider.parse_models(&body);
	if models.is_empty() {
		return Err(parola!("rust_api_risposta_inattesa"));
	}
	Ok(models)
}

// ── Comandi Tauri (solo webview `main`; la chiave non torna MAI al frontend) ──

/// Testa la chiave contro il provider e, SOLO se valida, la salva nel keychain.
/// Ritorna i modelli disponibili (alimentano il selettore FR2.11). Per `custom`
/// serve anche `base_url` (endpoint OpenAI-compatibile scelto dall'utente),
/// salvata INSIEME alla chiave nel keychain.
#[tauri::command]
pub async fn provider_set_key(
	webview: tauri::Webview,
	provider: String,
	key: String,
	base_url: Option<String>,
	state: tauri::State<'_, super::session::ApiTransportState>,
) -> Result<Vec<ProviderModel>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let kind = ProviderKind::parse(&provider)?;
	let key = key.trim().to_string();
	if key.is_empty() {
		return Err(parola!("rust_api_inserisci_chiave"));
	}

	if kind == ProviderKind::Custom {
		let base = normalize_base_url(
			base_url.as_deref().ok_or_else(|| parola!("rust_api_inserisci_url"))?,
		)?;
		let models = fetch_models(&state.http, kind, &base, &key).await?;
		let stored = serde_json::json!({ "baseUrl": base, "key": key }).to_string();
		keychain_write_key(kind, &stored)?;
		state.base_urls.lock().unwrap().insert(kind, base);
		state.models.lock().unwrap().insert(kind, models.clone());
		return Ok(models);
	}

	let models = fetch_models(&state.http, kind, &state.base_url(kind), &key).await?;
	keychain_write_key(kind, &key)?;
	state.models.lock().unwrap().insert(kind, models.clone());
	Ok(models)
}

/// La base URL salvata dell'endpoint personalizzato (per mostrarla nelle Opzioni).
#[tauri::command]
pub fn provider_custom_base(webview: tauri::Webview) -> Result<Option<String>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	custom_base_url()
}

/// C'è una chiave salvata per il provider? (solo presente/assente, mai il valore)
#[tauri::command]
pub fn provider_key_status(webview: tauri::Webview, provider: String) -> Result<bool, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let kind = ProviderKind::parse(&provider)?;
	Ok(keychain_read_key(kind)?.is_some())
}

/// Rimuove la chiave dal keychain (idempotente) e svuota la cache modelli del provider.
#[tauri::command]
pub fn provider_clear_key(
	webview: tauri::Webview,
	provider: String,
	state: tauri::State<'_, super::session::ApiTransportState>,
) -> Result<(), String> {
	crate::webview_guard::ensure_main(&webview)?;
	let kind = ProviderKind::parse(&provider)?;
	keychain_delete_key(kind)?;
	state.models.lock().unwrap().remove(&kind);
	if kind == ProviderKind::Custom {
		state.base_urls.lock().unwrap().remove(&kind);
	}
	Ok(())
}

/// Modelli disponibili con la chiave salvata (refresh per il selettore all'avvio).
#[tauri::command]
pub async fn provider_models(
	webview: tauri::Webview,
	provider: String,
	state: tauri::State<'_, super::session::ApiTransportState>,
) -> Result<Vec<ProviderModel>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let kind = ProviderKind::parse(&provider)?;
	let Some(key) = keychain_read_key(kind)? else {
		return Ok(Vec::new()); // nessuna chiave = nessun modello, non un errore
	};
	let models = fetch_models(&state.http, kind, &state.base_url(kind), &key).await?;
	state.models.lock().unwrap().insert(kind, models.clone());
	Ok(models)
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::api_transport::providers::ops;

	const MODELS_JSON: &str = r#"{
		"data": [
			{ "id": "claude-fable-5", "display_name": "Claude Fable 5", "max_tokens": 128000,
			  "capabilities": { "thinking": { "types": { "adaptive": { "supported": true } } } } },
			{ "id": "claude-opus-4-8", "display_name": "Claude Opus 4.8", "max_tokens": 128000,
			  "capabilities": { "thinking": { "types": { "adaptive": { "supported": true } } } } },
			{ "id": "claude-haiku-4-5", "display_name": "Claude Haiku 4.5", "max_tokens": 64000,
			  "capabilities": { "thinking": { "types": { "adaptive": { "supported": false } } } } }
		],
		"has_more": false
	}"#;

	#[test]
	fn parse_models_estrae_id_nome_tetto_e_adaptive() {
		let models = parse_models_json(MODELS_JSON);
		assert_eq!(models.len(), 3);
		assert_eq!(models[1].id, "claude-opus-4-8");
		assert_eq!(models[1].display_name, "Claude Opus 4.8");
		assert_eq!(models[1].max_output_tokens, 128_000);
		assert!(models[1].adaptive);
		assert!(!models[2].adaptive, "haiku senza adaptive");
	}

	#[test]
	fn parse_models_difensivo_su_campi_mancanti_e_json_rotto() {
		assert!(parse_models_json("non-json").is_empty());
		assert!(parse_models_json(r#"{"data": "non-array"}"#).is_empty());
		let m = parse_models_json(r#"{"data":[{"id":"claude-x"}]}"#);
		assert_eq!(m[0].display_name, "claude-x", "display_name assente → l'id");
		assert_eq!(m[0].max_output_tokens, 32_000, "tetto assente → default prudente");
		assert!(!m[0].adaptive, "capabilities assente → niente adaptive");
	}

	#[test]
	fn default_model_anthropic_preferisce_opus_altrimenti_il_primo() {
		let provider = ops(crate::api_transport::ProviderKind::Anthropic);
		let models = parse_models_json(MODELS_JSON);
		assert_eq!(provider.default_model(&models).unwrap().id, "claude-opus-4-8");
		let no_opus: Vec<ProviderModel> =
			models.iter().filter(|m| !m.id.contains("opus")).cloned().collect();
		assert_eq!(provider.default_model(&no_opus).unwrap().id, "claude-fable-5");
		assert!(provider.default_model(&[]).is_none());
	}

	#[test]
	fn request_max_tokens_generoso_ma_entro_il_tetto() {
		let models = parse_models_json(MODELS_JSON);
		assert_eq!(request_max_tokens(&models[0]), 64_000, "streaming: generoso");
		assert_eq!(request_max_tokens(&models[2]), 64_000, "haiku: proprio al tetto");
		let piccolo = ProviderModel {
			id: "x".into(),
			display_name: "x".into(),
			max_output_tokens: 8_192,
			adaptive: false,
			context_window: 0,
		};
		assert_eq!(request_max_tokens(&piccolo), 8_192, "mai oltre il tetto del modello");
	}

	#[test]
	fn provider_kind_parse_ed_entry_keychain_distinte() {
		use crate::api_transport::ProviderKind as K;
		assert_eq!(K::parse("anthropic").unwrap(), K::Anthropic);
		assert_eq!(K::parse("openai").unwrap(), K::OpenAi);
		assert_eq!(K::parse("google").unwrap(), K::Google);
		assert_eq!(K::parse("cerebras").unwrap(), K::Cerebras);
		assert_eq!(K::parse("groq").unwrap(), K::Groq);
		assert_eq!(K::parse("openrouter").unwrap(), K::OpenRouter);
		assert_eq!(K::parse("moonshot").unwrap(), K::Moonshot);
		assert_eq!(K::parse("qwen").unwrap(), K::Qwen);
		assert_eq!(K::parse("zhipu").unwrap(), K::Zhipu);
		assert_eq!(K::parse("lumo").unwrap(), K::Lumo);
		assert_eq!(K::parse("custom").unwrap(), K::Custom);
		assert!(K::parse("boh").is_err());
		let entries: Vec<&str> = K::ALL.iter().map(|k| k.key_entry()).collect();
		let uniq: std::collections::HashSet<_> = entries.iter().collect();
		assert_eq!(uniq.len(), K::ALL.len(), "una entry keychain distinta per provider");
	}

	#[test]
	fn normalize_base_url_valida_e_ripulisce() {
		assert_eq!(
			normalize_base_url(" https://api.esempio.com/v1/ ").unwrap(),
			"https://api.esempio.com/v1"
		);
		assert_eq!(
			normalize_base_url("http://localhost:11434/v1").unwrap(),
			"http://localhost:11434/v1",
			"http nudo ammesso per i server locali (es. Ollama)"
		);
		assert!(normalize_base_url("ftp://x").is_err());
		assert!(normalize_base_url("api.esempio.com").is_err(), "serve lo schema");
		assert!(normalize_base_url("https://x").is_err(), "troppo corto");
	}
}
