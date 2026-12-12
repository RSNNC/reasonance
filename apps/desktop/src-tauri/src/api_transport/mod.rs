//! Trasporto API-diretta (FR1.1 / issue #102): Reasonance parla direttamente col
//! provider AI scelto usando la chiave API dell'utente — NESSUNA CLI richiesta.
//!
//! MULTI-PROVIDER: Anthropic, OpenAI e Google Gemini stanno dietro lo stesso nucleo
//! (`session.rs`) tramite il contratto `providers::ProviderOps` (URL, header, corpo
//! della richiesta, ricostruzione del turno). Il frontend riceve i payload grezzi
//! dello streaming e li normalizza col parser del provider (transport-contract).
//!
//! Divisione dei compiti (stessa filosofia del trasporto CLI):
//!  - Rust = chiave (keychain, una entry per provider), richiesta HTTP, streaming
//!    SSE, cronologia della sessione (le API sono stateless: i turni li rimandiamo noi);
//!  - TS = normalizzazione dei payload in `AgentEvent` (un parser per provider).
//!
//! La chiave API NON attraversa mai il frontend dopo il salvataggio.

pub mod key;
pub mod providers;
pub mod session;
pub mod sse;

/// Un provider supportato dal trasporto API-diretta. I tre "nativi" hanno un
/// protocollo proprio; gli altri parlano tutti Chat Completions OpenAI-compatibile
/// (un'unica implementazione, preset diversi); `Custom` è un endpoint compatibile
/// con base URL scelta dall'utente (salvata nel keychain INSIEME alla chiave: il
/// frontend non fornisce mai URL a runtime).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ProviderKind {
	Anthropic,
	OpenAi,
	Google,
	Cerebras,
	Groq,
	OpenRouter,
	Moonshot,
	Qwen,
	Zhipu,
	Lumo,
	Custom,
}

impl ProviderKind {
	pub const ALL: [ProviderKind; 11] = [
		Self::Anthropic,
		Self::OpenAi,
		Self::Google,
		Self::Cerebras,
		Self::Groq,
		Self::OpenRouter,
		Self::Moonshot,
		Self::Qwen,
		Self::Zhipu,
		Self::Lumo,
		Self::Custom,
	];

	/// Parsa l'identificatore usato dal frontend (stringa stabile, non il label).
	pub fn parse(s: &str) -> Result<Self, String> {
		match s {
			"anthropic" => Ok(Self::Anthropic),
			"openai" => Ok(Self::OpenAi),
			"google" => Ok(Self::Google),
			"cerebras" => Ok(Self::Cerebras),
			"groq" => Ok(Self::Groq),
			"openrouter" => Ok(Self::OpenRouter),
			"moonshot" => Ok(Self::Moonshot),
			"qwen" => Ok(Self::Qwen),
			"zhipu" => Ok(Self::Zhipu),
			"lumo" => Ok(Self::Lumo),
			"custom" => Ok(Self::Custom),
			other => Err(format!("provider sconosciuto: {other}")),
		}
	}

	/// Entry del keychain (servizio `com.reasonance.app`) con la chiave del provider.
	/// Per `Custom` la entry contiene un JSON `{baseUrl, key}` (vedi `key.rs`).
	pub fn key_entry(self) -> &'static str {
		match self {
			Self::Anthropic => "provider-anthropic-api-key",
			Self::OpenAi => "provider-openai-api-key",
			Self::Google => "provider-google-api-key",
			Self::Cerebras => "provider-cerebras-api-key",
			Self::Groq => "provider-groq-api-key",
			Self::OpenRouter => "provider-openrouter-api-key",
			Self::Moonshot => "provider-moonshot-api-key",
			Self::Qwen => "provider-qwen-api-key",
			Self::Zhipu => "provider-zhipu-api-key",
			Self::Lumo => "provider-lumo-api-key",
			Self::Custom => "provider-custom-endpoint",
		}
	}

	/// Base URL reale del provider (overridabile per-provider nei test). Per i
	/// compatibili include il prefisso di versione: models = `{base}/models`,
	/// chat = `{base}/chat/completions`. `Custom` non ha default: la base arriva
	/// dal keychain (vuota qui = mai usata direttamente).
	pub fn default_base_url(self) -> &'static str {
		match self {
			Self::Anthropic => "https://api.anthropic.com",
			Self::OpenAi => "https://api.openai.com",
			Self::Google => "https://generativelanguage.googleapis.com",
			Self::Cerebras => "https://api.cerebras.ai/v1",
			Self::Groq => "https://api.groq.com/openai/v1",
			Self::OpenRouter => "https://openrouter.ai/api/v1",
			Self::Moonshot => "https://api.moonshot.ai/v1",
			Self::Qwen => "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
			Self::Zhipu => "https://api.z.ai/api/paas/v4",
			Self::Lumo => "https://lumo-api.proton.me/v1",
			Self::Custom => "",
		}
	}
}
