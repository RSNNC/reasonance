//! I limiti dell'abbonamento di Codex PRIMA del primo messaggio (#354).
//!
//! Il processo della chat (`codex_app_server.rs`) chiede `account/rateLimits/read` solo quando il primo turno è partito, e
//! la persona vuole sapere quanto resta già nel menu «Chi lavora con te», prima di scrivere. Qui si accende `codex app-server`
//! per un attimo, solo per questo: `initialize`, `initialized`, `account/rateLimits/read`, e si spegne. È gratis (nessun
//! messaggio al modello, nessun thread) e non tocca le chat in corso: è un processo a parte, con l'ambiente dell'account che
//! si chiede (`CODEX_HOME`), spento sempre, anche se la CLI non risponde.
//!
//! La risposta torna alla pagina com'è (`result` di `account/rateLimits/read`): la forma la legge il contratto del trasporto
//! (`CodexAppServerParser`), come per i limiti letti a chat cominciata. Una CLI senza l'app-server nella ricetta, o troppo
//! vecchia per averlo, non ha niente da dire: `None`, non un errore.

use serde_json::{json, Value};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

/// Quanto si aspetta, in tutto, che l'app-server risponda; oltre, niente (e il processo si spegne).
#[cfg(not(test))]
const ATTESA: Duration = Duration::from_secs(12);
#[cfg(test)]
const ATTESA: Duration = Duration::from_secs(3);
const NOME_CLIENT: &str = "reasonance";

/// Accende `programma args`, gli chiede i limiti e lo spegne. `Ok(None)`: la CLI ha risposto che non li dà (nessun
/// accesso ChatGPT, una chiave al posto dell'abbonamento).
pub(crate) async fn leggi(programma: &str, args: &[String], envs: &[(String, String)]) -> Result<Option<Value>, String> {
	let mut comando = crate::processi::comando_tokio_albero(programma);
	comando
		.args(args)
		.envs(envs.iter().map(|(k, v)| (k.as_str(), v.as_str())))
		.stdin(Stdio::piped())
		.stdout(Stdio::piped())
		.stderr(Stdio::null())
		.current_dir(std::env::temp_dir())
		.kill_on_drop(true);
	let mut figlio = comando.spawn().map_err(|e| format!("`{programma}` non parte: {e}"))?;
	let (Some(mut stdin), Some(stdout)) = (figlio.stdin.take(), figlio.stdout.take()) else {
		crate::processi::abbatti_albero(figlio);
		return Err("nessuno stdin o stdout".into());
	};
	let lavoro = async {
		let mut righe = BufReader::new(stdout).lines();
		manda(
			&mut stdin,
			json!({
				"id": 1,
				"method": "initialize",
				"params": {
					"clientInfo": { "name": NOME_CLIENT, "title": "Reasonance", "version": env!("CARGO_PKG_VERSION") },
					"capabilities": { "experimentalApi": false, "requestAttestation": false }
				}
			}),
		)
		.await?;
		risposta(&mut righe, 1).await?.map_err(|e| format!("initialize: {e}"))?;
		manda(&mut stdin, json!({ "method": "initialized" })).await?;
		manda(&mut stdin, json!({ "id": 2, "method": "account/rateLimits/read" })).await?;
		match risposta(&mut righe, 2).await? {
			Ok(result) => Ok(Some(result)),
			// la CLI dice che i limiti non ci sono (accesso con una chiave, nessun account): non è un guasto
			Err(_) => Ok(None),
		}
	};
	let esito = match tokio::time::timeout(ATTESA, lavoro).await {
		Ok(r) => r,
		Err(_) => Err("l'app-server non ha risposto in tempo".to_string()),
	};
	drop(stdin);
	crate::processi::abbatti_albero(figlio);
	esito
}

async fn manda(stdin: &mut tokio::process::ChildStdin, v: Value) -> Result<(), String> {
	let mut b = v.to_string().into_bytes();
	b.push(b'\n');
	stdin.write_all(&b).await.map_err(|e| e.to_string())?;
	stdin.flush().await.map_err(|e| e.to_string())
}

/// Legge righe finché non arriva la risposta all'`id`: `Ok(result)`, o `Err(errore)` se la CLI risponde con un errore. Le
/// notifiche e le righe che non sono JSON si lasciano passare.
async fn risposta(
	righe: &mut tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
	id: u64,
) -> Result<Result<Value, String>, String> {
	loop {
		let Some(riga) = righe.next_line().await.map_err(|e| e.to_string())? else {
			return Err("l'app-server è uscito prima di rispondere".into());
		};
		let Ok(v) = serde_json::from_str::<Value>(&riga) else { continue };
		if v.get("method").is_some() || v.get("id").and_then(Value::as_u64) != Some(id) {
			continue;
		}
		return Ok(match v.get("error") {
			Some(e) => Err(e.to_string()),
			None => Ok(v.get("result").cloned().unwrap_or(Value::Null)),
		});
	}
}

/// Come `leggi`, ma solo se per quell'account non c'è già un `codex app-server` della chat (`Sessioni::account_vivo`): lui i limiti li dice a ogni
/// turno, e un secondo processo sullo stesso `CODEX_HOME` rischia di rinnovare l'accesso insieme al primo (uno invalida l'altro). In quel caso
/// `Ok(None)`: la pagina tiene la misura che la chat le ha già dato, com'è.
pub(crate) async fn leggi_se_libero(
	sessioni: &crate::codex_app_server::Sessioni,
	programma: &str,
	args: &[String],
	envs: &[(String, String)],
) -> Result<Option<Value>, String> {
	if sessioni.account_vivo(&crate::codex_app_server::casa_dell_account(envs)) {
		return Ok(None);
	}
	leggi(programma, args, envs).await
}

/// I limiti dell'abbonamento di una CLI che parla l'app-server (Codex), per un account (#373) o per quello di sempre. La
/// pagina li legge con lo stesso lettore della chat. `None` = non ce n'è uno da dire: la CLI non ha l'app-server, non dà i limiti, o la
/// chat di quell'account è già accesa e i limiti li dice lei.
#[tauri::command]
pub async fn cli_limiti(
	webview: tauri::Webview,
	app: tauri::AppHandle,
	state: tauri::State<'_, crate::agent::AgentState>,
	cli: String,
	profile: Option<String>,
) -> Result<Option<Value>, String> {
	crate::webview_guard::ensure_main(&webview)?;
	let ricetta = crate::recipe::get(&cli)?;
	let Some(server) = ricetta
		.session_server
		.as_ref()
		.filter(|s| s.protocol == crate::recipe::SessionServerProtocol::CodexAppServer)
	else {
		return Ok(None);
	};
	// come la chat (`codex_app_server.rs`, `troppo_vecchia`): un Codex senza l'app-server di serie non lo si lancia nemmeno per leggere
	if let Some(v) = crate::claude::versione_per_il_lancio(&cli).await {
		if crate::versione::troppo_vecchia(&v, &server.min_version) {
			return Ok(None);
		}
	}
	let programma = crate::claude::resolve_program(&ricetta.binary).await;
	let ambiente = crate::profili::ambiente_per(&app, &cli, profile.as_deref()).await?;
	let r = leggi_se_libero(&state.1, &programma, &server.args, &ambiente).await;
	#[cfg(feature = "diagnostica")]
	eprintln!("[cli_limiti] {cli} → {r:?}");
	r
}

#[cfg(test)]
pub(crate) mod tests {
	use super::*;
	use std::path::PathBuf;

	/// Un finto app-server: risponde come quello vero (forme di Codex 0.179.0, valori finti). `MODO`: `limiti` risponde ai
	/// limiti; `errore` risponde con un errore (nessun account); `muto` non risponde a `account/rateLimits/read`;
	/// `esce` esce dopo `initialize`. Scrive il suo pid in `PID` e `ricevuto` in `RICEVUTO`, per vedere che cosa gli è arrivato.
	pub(crate) fn finto(nome: &str, modo: &str) -> (String, Vec<String>, Vec<(String, String)>, PathBuf) {
		let d = std::env::temp_dir().join(format!("reasonance-354-{nome}-{}", std::process::id()));
		let _ = std::fs::remove_dir_all(&d);
		std::fs::create_dir_all(&d).unwrap();
		let copione = d.join("finto.mjs");
		std::fs::write(
			&copione,
			r#"
import { createInterface } from 'node:readline';
import { appendFileSync, writeFileSync } from 'node:fs';
writeFileSync(process.env.PID, String(process.pid));
const scrivi = (m) => process.stdout.write(JSON.stringify(m) + '\n');
createInterface({ input: process.stdin }).on('line', (r) => {
	appendFileSync(process.env.RICEVUTO, r + '\n');
	const m = JSON.parse(r);
	if (m.method === 'initialize') {
		scrivi({ method: 'account/updated', params: {} });
		scrivi({ id: m.id, result: { userAgent: 'finto/0.179.0' } });
		if (process.env.MODO === 'esce') process.exit(0);
	}
	if (m.method === 'account/rateLimits/read') {
		if (process.env.MODO === 'muto') return;
		if (process.env.MODO === 'errore') return scrivi({ id: m.id, error: { code: -32600, message: 'codex account authentication required to read rate limits' } });
		scrivi({ id: m.id, result: { ordinaryUsageAllowed: true, rateLimits: { limitId: 'codex', primary: { usedPercent: 23, windowDurationMins: 10080, resetsAt: 1798347533 }, secondary: null, credits: { hasCredits: false, unlimited: false, balance: null }, planType: 'plus', rateLimitReachedType: null } } });
	}
});
"#,
		)
		.unwrap();
		let envs = vec![
			("MODO".to_string(), modo.to_string()),
			("PID".to_string(), d.join("pid").to_string_lossy().into_owned()),
			("RICEVUTO".to_string(), d.join("ricevuto").to_string_lossy().into_owned()),
		];
		("node".into(), vec![copione.to_string_lossy().into_owned()], envs, d)
	}

	fn vivo(pid: u32) -> bool {
		std::path::Path::new(&format!("/proc/{pid}")).exists()
	}

	#[tokio::test]
	async fn i_limiti_arrivano_com_e_e_il_processo_si_spegne() {
		let (p, a, e, d) = finto("limiti", "limiti");
		let r = leggi(&p, &a, &e).await.unwrap().expect("i limiti");
		assert_eq!(r["rateLimits"]["primary"]["usedPercent"], 23);
		assert_eq!(r["rateLimits"]["planType"], "plus");
		// l'ordine del protocollo: initialize, initialized, poi la lettura; nessun thread, nessun turno
		let ricevuto = std::fs::read_to_string(d.join("ricevuto")).unwrap();
		let metodi: Vec<String> = ricevuto
			.lines()
			.map(|l| serde_json::from_str::<Value>(l).unwrap()["method"].as_str().unwrap().to_string())
			.collect();
		assert_eq!(metodi, ["initialize", "initialized", "account/rateLimits/read"]);
		let pid: u32 = std::fs::read_to_string(d.join("pid")).unwrap().trim().parse().unwrap();
		for _ in 0..40 {
			if !vivo(pid) {
				break;
			}
			tokio::time::sleep(Duration::from_millis(50)).await;
		}
		assert!(!vivo(pid), "il processo è rimasto acceso");
	}

	#[tokio::test]
	async fn senza_account_la_cli_risponde_con_un_errore_e_non_c_e_niente_da_dire() {
		let (p, a, e, _) = finto("errore", "errore");
		assert_eq!(leggi(&p, &a, &e).await, Ok(None));
	}

	#[tokio::test]
	async fn un_app_server_muto_non_tiene_acceso_il_processo() {
		let (p, a, e, d) = finto("muto", "muto");
		let r = leggi(&p, &a, &e).await;
		assert!(r.is_err(), "{r:?}");
		let pid: u32 = std::fs::read_to_string(d.join("pid")).unwrap().trim().parse().unwrap();
		for _ in 0..40 {
			if !vivo(pid) {
				break;
			}
			tokio::time::sleep(Duration::from_millis(50)).await;
		}
		assert!(!vivo(pid), "il processo muto è rimasto acceso");
	}

	#[tokio::test]
	async fn un_processo_che_esce_subito_e_un_errore_non_un_blocco() {
		let (p, a, e, _) = finto("esce", "esce");
		assert!(leggi(&p, &a, &e).await.is_err());
		assert!(leggi("questo-programma-non-esiste-354", &[], &[]).await.is_err());
	}
}
