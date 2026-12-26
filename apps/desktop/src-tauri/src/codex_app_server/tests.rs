//! Le prove dell'attore (#421). Il finto app-server che riproduce le trascrizioni vere (`riproduci.mjs`) per le forme, e uno
//! con stato (`finto-app-server.mjs`) per la prova di forza.

use super::*;
use std::path::{Path, PathBuf};

fn fixture(nome: &str) -> PathBuf {
	PathBuf::from(env!("CARGO_MANIFEST_DIR"))
		.join("../../../packages/transport-contract/tests/fixtures/codex-app-server")
		.join(nome)
}

fn yolo() -> crate::recipe::Autonomia {
	crate::recipe::get("codex").unwrap().session_server.as_ref().unwrap().autonomy.clone()
}

fn cartella(nome: &str) -> PathBuf {
	let d = std::env::temp_dir().join(format!("reasonance-421-{nome}-{}", std::process::id()));
	let _ = std::fs::remove_dir_all(&d);
	std::fs::create_dir_all(&d).unwrap();
	d
}

/// Un messaggio per il finto che riproduce `trascrizione`.
fn messaggio(trascrizione: &Path, chiave: &str, riprendi: bool, testo: &str) -> Richiesta {
	Richiesta {
		chiave: chiave.into(),
		riprendi,
		programma: "node".into(),
		args: vec![
			fixture("riproduci.mjs").to_string_lossy().into_owned(),
			trascrizione.to_string_lossy().into_owned(),
		],
		min_version: "0.0.0".into(),
		autonomia: yolo(),
		versione: None,
		envs: vec![],
		cwd: None,
		istruzioni: "You are working inside Reasonance.".into(),
		mcp_url: None,
		testo: testo.into(),
		immagini: vec![],
		allegati: None,
		model: None,
		effort: None,
		effort_di_serie: None,
	}
}

/// Una trascrizione vera, cambiata da `cambia` (righe intere tolte, ripetute o spostate: mai forme inventate).
fn trascrizione_cambiata(nome: &str, file: &str, cambia: impl FnOnce(&mut Vec<String>)) -> PathBuf {
	let mut righe: Vec<String> = std::fs::read_to_string(fixture(file)).unwrap().lines().map(str::to_string).collect();
	cambia(&mut righe);
	let p = cartella(nome).join("trascrizione.jsonl");
	std::fs::write(&p, righe.join("\n") + "\n").unwrap();
	p
}

fn unite(nome: &str, file: &[&str]) -> PathBuf {
	trascrizione_cambiata(nome, file[0], |r| {
		for f in &file[1..] {
			r.extend(std::fs::read_to_string(fixture(f)).unwrap().lines().map(str::to_string));
		}
	})
}

type Righe = Arc<Mutex<Vec<AgentLine>>>;

fn ascolto() -> (Ascolto, Righe) {
	let righe: Righe = Arc::new(Mutex::new(Vec::new()));
	let r = righe.clone();
	(Arc::new(move |l| r.lock().unwrap().push(l)), righe)
}

fn uscite(r: &Righe) -> Vec<(Option<i32>, Option<String>)> {
	r.lock()
		.unwrap()
		.iter()
		.filter_map(|l| match l {
			AgentLine::Exit { code, thread, chat } => {
				assert!(*chat, "un'uscita dell'attore dice che è della chat");
				Some((*code, thread.clone()))
			}
			_ => None,
		})
		.collect()
}

async fn fino_all_uscita(r: &Righe) {
	for _ in 0..400 {
		if !uscite(r).is_empty() {
			return;
		}
		tokio::time::sleep(Duration::from_millis(25)).await;
	}
	panic!("il turno non ha ricevuto la sua uscita: {:?}", r.lock().unwrap());
}

fn metodi(r: &Righe) -> Vec<String> {
	r.lock()
		.unwrap()
		.iter()
		.filter_map(|l| match l {
			AgentLine::Stdout { line } => serde_json::from_str::<Value>(line).ok()?.get("method")?.as_str().map(str::to_string),
			_ => None,
		})
		.collect()
}

fn thread_registrato() -> String {
	let t = std::fs::read_to_string(fixture("conversazione.jsonl")).unwrap();
	let r: Value = serde_json::from_str(t.lines().find(|l| l.contains("\"thread/started\"")).unwrap()).unwrap();
	r["msg"]["params"]["thread"]["id"].as_str().unwrap().to_string()
}

/// Le richieste che il finto ha ricevuto (`RIPRODUCI_REGISTRO`), con quel metodo.
fn ricevute(registro: &Path, metodo: &str) -> Vec<Value> {
	std::fs::read_to_string(registro)
		.unwrap_or_default()
		.lines()
		.filter_map(|l| serde_json::from_str::<Value>(l).ok())
		.filter(|m| m["method"] == metodo)
		.collect()
}

fn vivo(pid: u32) -> bool {
	// un processo finito ma non ancora raccolto non è vivo
	std::fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|s| !s.contains(") Z "))
}

// ── le funzioni pure ──

#[test]
fn il_thread_si_apre_in_modalita_autonoma_con_le_istruzioni_e_il_server_mcp() {
	let a = yolo();
	let o = OpzioniThread { cwd: Some("/progetto"), istruzioni: "Hi", mcp_url: Some("http://127.0.0.1:1/mcp"), autonomia: &a };
	for riprendi in [None, Some("t-1")] {
		let p = parametri_thread(riprendi, &o);
		assert_eq!(p["approvalPolicy"], "never");
		assert_eq!(p["sandbox"], "danger-full-access");
		assert_eq!(p["developerInstructions"], "Hi");
		assert_eq!(p["cwd"], "/progetto");
		assert_eq!(p["config"]["mcp_servers.reasonance_browser.url"], "http://127.0.0.1:1/mcp");
		assert_eq!(p["config"]["mcp_servers.reasonance_browser.tool_timeout_sec"], 1800);
		assert_eq!(p.get("threadId").and_then(Value::as_str), riprendi);
	}
}

#[test]
fn il_turno_porta_modello_e_livello_solo_se_scelti() {
	let p = parametri_turno("t", vec![testo_utente("ciao"), immagine_locale("/a.png")], Some("gpt-5.5"), Some("high"));
	assert_eq!(p["model"], "gpt-5.5");
	assert_eq!(p["effort"], "high");
	assert_eq!(p["input"][1], json!({ "type": "localImage", "path": "/a.png" }));
	let p = parametri_turno("t", vec![], Some("default"), Some("default"));
	assert!(p.get("model").is_none() && p.get("effort").is_none());
}

#[test]
fn le_richieste_del_server_si_accettano_ma_le_domande_no() {
	assert_eq!(risposta_alla_richiesta("item/commandExecution/requestApproval", &json!({})).unwrap()["decision"], "accept");
	assert_eq!(risposta_alla_richiesta("execCommandApproval", &json!({})).unwrap()["decision"], "approved");
	let p = risposta_alla_richiesta(
		"item/permissions/requestApproval",
		&json!({ "permissions": { "network": { "enabled": true }, "fileSystem": null } }),
	)
	.unwrap();
	assert_eq!(p, json!({ "permissions": { "network": { "enabled": true } }, "scope": "session" }));
	assert_eq!(risposta_alla_richiesta("mcpServer/elicitation/request", &json!({})).unwrap()["action"], "decline");
	assert!(risposta_alla_richiesta("item/tool/requestUserInput", &json!({})).is_err());
}

// ── l'attore, sulle trascrizioni vere ──

/// Due messaggi, un processo: le righe tradotte e UN'uscita per turno, col thread vero, mezzo secondo dopo la fine.
#[tokio::test]
async fn due_messaggi_un_processo_e_un_uscita_per_turno() {
	let p = fixture("conversazione.jsonl");
	let s = Sessioni::default();
	let (a1, r1) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ciao"), a1).await.unwrap();
	let pid = s.pid("prov");
	fino_all_uscita(&r1).await;
	let (a2, r2) = ascolto();
	s.invia(messaggio(&p, "prov", false, "PROVA-AZIONI"), a2).await.unwrap();
	fino_all_uscita(&r2).await;
	assert_eq!(s.pid("prov"), pid, "lo stesso processo");
	let thread = thread_registrato();
	assert_eq!(uscite(&r1), vec![(Some(0), Some(thread.clone()))]);
	assert_eq!(uscite(&r2), vec![(Some(0), Some(thread.clone()))]);
	assert!(metodi(&r1).contains(&"item/agentMessage/delta".to_string()));
	assert!(format!("{:?}", r2.lock().unwrap()).contains("commandExecution"));
	// la chiave del thread porta allo stesso attore
	assert_eq!(s.quante(), 1);
	assert_eq!(s.pid(&thread), pid);
	s.chiudi_e_attendi("prov").await;
	assert_eq!(s.quante(), 0);
	// spento senza aspettare (`chiudi`): esce subito dopo
	for _ in 0..100 {
		if !vivo(pid.unwrap()) {
			break;
		}
		tokio::time::sleep(Duration::from_millis(20)).await;
	}
	assert!(!vivo(pid.unwrap()));
}

/// «Ferma» a metà: turn/interrupt, il turno finisce fermato, il processo resta e il messaggio dopo va a lui.
#[tokio::test]
async fn ferma_interrompe_il_turno_e_il_processo_resta() {
	let p = fixture("conversazione.jsonl");
	let s = Sessioni::default();
	let (a1, r1) = ascolto();
	s.invia(messaggio(&p, "prov", false, "PROVA-LENTO 20"), a1).await.unwrap();
	let pid = s.pid("prov");
	assert!(s.ferma("prov"));
	fino_all_uscita(&r1).await;
	assert!(format!("{:?}", r1.lock().unwrap()).contains("interrupted"));
	let (a2, r2) = ascolto();
	s.invia(messaggio(&p, "prov", false, "dopo il ferma"), a2).await.unwrap();
	fino_all_uscita(&r2).await;
	assert_eq!(s.pid("prov"), pid);
	s.chiudi_e_attendi("prov").await;
}

/// Dopo un riavvio: un processo nuovo riprende il thread salvato e la chat continua.
#[tokio::test]
async fn la_chat_riprende_dopo_un_riavvio() {
	let p = fixture("ripresa.jsonl");
	let s = Sessioni::default();
	let thread = thread_registrato();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, &thread, true, "ancora qui?"), a).await.unwrap();
	fino_all_uscita(&r).await;
	assert_eq!(uscite(&r), vec![(Some(0), Some(thread.clone()))]);
	s.chiudi_e_attendi(&thread).await;
}

/// `turn/steer` (#396) e `thread/fork` (#397): l'attore li sa mandare.
#[tokio::test]
async fn l_attore_sa_guidare_un_turno_e_biforcare_il_thread() {
	let p = fixture("conversazione.jsonl");
	let s = Sessioni::default();
	let thread = thread_registrato();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "PROVA-LENTO 20"), a).await.unwrap();
	// l'id del turno arriva con turn/started
	let mut turn_id = None;
	for _ in 0..100 {
		turn_id = r.lock().unwrap().iter().find_map(|l| match l {
			AgentLine::Stdout { line } if line.contains("\"turn/started\"") => {
				serde_json::from_str::<Value>(line).ok()?.pointer("/params/turn/id")?.as_str().map(str::to_string)
			}
			_ => None,
		});
		if turn_id.is_some() {
			break;
		}
		tokio::time::sleep(Duration::from_millis(20)).await;
	}
	let g = s
		.richiedi(
			"prov",
			"turn/steer",
			json!({ "threadId": thread, "expectedTurnId": turn_id.unwrap(), "input": [testo_utente("anche questo")] }),
		)
		.await
		.unwrap();
	assert!(g.get("turnId").is_some(), "{g}");
	s.ferma("prov");
	fino_all_uscita(&r).await;
	let f = s.richiedi("prov", "thread/fork", json!({ "threadId": thread, "excludeTurns": true })).await.unwrap();
	assert_ne!(f.pointer("/thread/id").and_then(Value::as_str), Some(thread.as_str()));
	s.chiudi_e_attendi("prov").await;
}

/// Il ripiego: un programma che non risponde a initialize, che esce subito, che non c'è. L'attore se ne va.
#[cfg(unix)]
#[tokio::test]
async fn senza_risposta_a_initialize_si_ripiega() {
	let s = Sessioni::default();
	for (programma, args, versione) in [("sleep", vec!["30".to_string()], "t-sleep"), ("false", vec![], "t-false"), ("reasonance-non-esiste", vec![], "t-no")] {
		let mut r = messaggio(&fixture("conversazione.jsonl"), "prov", false, "ciao");
		r.programma = programma.into();
		r.args = args;
		r.versione = Some(versione.into());
		let (a, righe) = ascolto();
		// `sleep` aspetta ATTESA_INIZIO (15 s): qui si guarda il ripiego, non il tempo
		let esito = if programma == "sleep" {
			tokio::time::timeout(Duration::from_secs(20), s.invia(r, a)).await.unwrap()
		} else {
			s.invia(r, a).await
		};
		assert!(esito.is_err(), "{programma}");
		assert!(righe.lock().unwrap().is_empty(), "col ripiego la pagina non riceve niente dall'attore");
	}
	tokio::time::sleep(Duration::from_millis(100)).await;
	assert_eq!(s.quante(), 0, "dopo un ripiego l'attore se ne va: Ferma e Chiudi tornano a exec");
}

/// Il processo muore a metà turno: il turno riceve l'uscita col thread; il messaggio dopo riaccende e riprende.
#[cfg(unix)]
#[tokio::test]
async fn se_l_app_server_muore_a_meta_turno_il_turno_finisce() {
	let p = unite("muore", &["conversazione.jsonl", "ripresa.jsonl"]);
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "PROVA-LENTO 20"), a).await.unwrap();
	let pid = s.pid("prov").unwrap();
	// SAFETY: un segnale al finto che abbiamo acceso.
	unsafe { libc::kill(pid as i32, libc::SIGKILL) };
	fino_all_uscita(&r).await;
	assert_eq!(uscite(&r).len(), 1);
	assert_eq!(uscite(&r)[0].1, Some(thread_registrato()));
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ancora qui?"), a).await.unwrap();
	fino_all_uscita(&r).await;
	assert_ne!(s.pid("prov"), Some(pid));
	s.chiudi_e_attendi("prov").await;
}

/// Istruzioni nuove: il processo vecchio si spegne (ed è uscito) e quello nuovo riprende il thread.
#[cfg(unix)]
#[tokio::test]
async fn istruzioni_nuove_riaccendono_il_processo_e_riprendono_il_thread() {
	let p = unite("impronta", &["conversazione.jsonl", "ripresa.jsonl"]);
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	let vecchio = s.pid("prov").unwrap();
	let mut m = messaggio(&p, "prov", false, "ancora qui?");
	m.istruzioni = "altre".into();
	let (a, r) = ascolto();
	s.invia(m, a).await.unwrap();
	assert!(!vivo(vecchio), "il processo vecchio c'era ancora quando quello nuovo ha ripreso il thread");
	fino_all_uscita(&r).await;
	assert_ne!(s.pid("prov"), Some(vecchio));
	s.chiudi_e_attendi("prov").await;
}

/// Il primo messaggio di una chat nuova che Codex rifiuta: la riga in chiaro, l'uscita senza thread, il processo spento.
#[cfg(unix)]
#[tokio::test]
async fn un_primo_messaggio_rifiutato_esce_senza_thread_e_spegne_il_processo() {
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio(&fixture("conversazione.jsonl"), "prov", false, "non registrato"), a).await.unwrap();
	assert_eq!(uscite(&r), vec![(None, None)]);
	assert!(format!("{:?}", r.lock().unwrap()).contains("Codex"));
	tokio::time::sleep(Duration::from_millis(200)).await;
	assert_eq!(s.pid("prov"), None);
	s.chiudi_e_attendi("prov").await;
}

/// Lo stderr che arriva subito dopo il turno è del turno; l'uscita è l'ultima riga.
#[tokio::test]
async fn lo_stderr_subito_dopo_il_turno_e_ancora_del_turno() {
	let s = Sessioni::default();
	let mut m = messaggio(&fixture("conversazione.jsonl"), "prov", false, "ciao");
	m.envs = vec![("RIPRODUCI_STDERR_DOPO".into(), "access token could not be refreshed".into())];
	let (a, r) = ascolto();
	s.invia(m, a).await.unwrap();
	fino_all_uscita(&r).await;
	let righe = r.lock().unwrap().clone();
	assert!(righe.iter().any(|l| matches!(l, AgentLine::Stderr { line } if line.contains("could not be refreshed"))));
	assert!(matches!(righe.last(), Some(AgentLine::Exit { .. })));
	s.chiudi_e_attendi("prov").await;
}

/// Un turno fermato che non finisce: dopo ATTESA_FINE_TURNO il processo si spegne e il turno riceve l'uscita; il messaggio
/// in fila riparte in un processo nuovo che riprende il thread.
#[cfg(unix)]
#[tokio::test]
async fn un_turno_fermato_che_non_finisce_non_blocca_la_chat() {
	// la trascrizione tagliata prima di turn/steer: il turno lento non finisce mai
	let p = trascrizione_cambiata("bloccato", "conversazione.jsonl", |r| {
		let i = r.iter().position(|l| l.contains("\"turn/steer\"")).unwrap();
		r.truncate(i);
		r.extend(std::fs::read_to_string(fixture("ripresa.jsonl")).unwrap().lines().map(str::to_string));
	});
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	let (a1, r1) = ascolto();
	s.invia(messaggio(&p, "prov", false, "PROVA-LENTO 20"), a1).await.unwrap();
	let vecchio = s.pid("prov").unwrap();
	s.ferma("prov");
	let (a2, r2) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ancora qui?"), a2).await.unwrap();
	fino_all_uscita(&r1).await;
	fino_all_uscita(&r2).await;
	assert_eq!(uscite(&r1), vec![(None, Some(thread_registrato()))]);
	assert_eq!(uscite(&r2).len(), 1);
	assert!(!vivo(vecchio));
	s.chiudi_e_attendi("prov").await;
}

// ── i nove casi della quarta revisione ──

/// (c) «Ferma» durante il primo messaggio di una chat nuova (il processo si accende): il turno non parte, l'uscita è senza
/// thread e il processo si spegne (un thread senza turni, per la pagina, non esiste).
#[cfg(unix)]
#[tokio::test]
async fn c_ferma_durante_il_primo_messaggio_non_lascia_un_thread_vuoto() {
	let dir = cartella("c");
	let registro = dir.join("richieste.jsonl");
	let s = Sessioni::default();
	let mut m = messaggio(&fixture("conversazione.jsonl"), "prov", false, "ciao");
	m.envs = vec![("RIPRODUCI_REGISTRO".into(), registro.to_string_lossy().into_owned())];
	let (a, r) = ascolto();
	let ferma = async {
		tokio::time::sleep(Duration::from_millis(30)).await;
		s.ferma("prov")
	};
	let (esito, fermato) = tokio::join!(s.invia(m, a), ferma);
	assert!(esito.is_ok() && fermato);
	assert!(ricevute(&registro, "turn/start").is_empty(), "turn/start è partito lo stesso");
	assert_eq!(uscite(&r), vec![(None, None)]);
	assert_eq!(s.pid("prov"), None, "il processo del thread vuoto è rimasto acceso");
	s.chiudi_e_attendi("prov").await;
}

/// (e) «Automatico» su un thread ripreso: il livello di `config.toml` (`model_reasoning_effort`, dalla config/read).
#[tokio::test]
async fn e_automatico_manda_il_livello_di_config_toml() {
	let dir = cartella("e");
	let registro = dir.join("richieste.jsonl");
	let s = Sessioni::default();
	let thread = thread_registrato();
	let mut m = messaggio(&fixture("ripresa.jsonl"), &thread, true, "ancora qui?");
	m.envs = vec![("RIPRODUCI_REGISTRO".into(), registro.to_string_lossy().into_owned())];
	m.effort_di_serie = Some("low".into());
	let (a, r) = ascolto();
	s.invia(m, a).await.unwrap();
	fino_all_uscita(&r).await;
	let t = ricevute(&registro, "turn/start");
	assert_eq!(t[0]["params"]["effort"], "medium", "{}", t[0]);
	s.chiudi_e_attendi(&thread).await;
}

/// (f) «Automatico» dopo un livello scelto, senza livello in config.toml: quello di serie della pagina; senza neanche quello,
/// niente livello, e una riga nel registro.
#[tokio::test]
async fn f_automatico_senza_config_usa_quello_di_serie_o_lo_dice() {
	let dir = cartella("f");
	let registro = dir.join("richieste.jsonl");
	let p = trascrizione_cambiata("f-senza-config", "conversazione.jsonl", |r| r.retain(|l| !l.contains("\"config/read\"")));
	let s = Sessioni::default();
	let env = vec![("RIPRODUCI_REGISTRO".to_string(), registro.to_string_lossy().into_owned())];
	let mut m = messaggio(&p, "prov", false, "ciao");
	m.envs = env.clone();
	m.effort = Some("high".into());
	let (a, r) = ascolto();
	s.invia(m, a).await.unwrap();
	fino_all_uscita(&r).await;
	let mut m = messaggio(&p, "prov", false, "PROVA-AZIONI");
	m.envs = env.clone();
	m.effort_di_serie = Some("low".into());
	let (a, r) = ascolto();
	s.invia(m, a).await.unwrap();
	fino_all_uscita(&r).await;
	let mut m = messaggio(&p, "prov", false, "PROVA-RAGIONA");
	m.envs = env.clone();
	let (a, r3) = ascolto();
	s.invia(m, a).await.unwrap();
	fino_all_uscita(&r3).await;
	let t = ricevute(&registro, "turn/start");
	assert_eq!(t[0]["params"]["effort"], "high");
	assert_eq!(t[1]["params"]["effort"], "low");
	assert!(t[2]["params"].get("effort").is_none());
	assert!(r3.lock().unwrap().iter().any(|l| matches!(l, AgentLine::Registro { .. })), "il registro non lo dice");
	s.chiudi_e_attendi("prov").await;
}

/// (g) un `turn/completed` vecchio arrivato fra turn/start e turn/started non chiude il turno nuovo.
#[tokio::test]
async fn g_un_turn_completed_vecchio_prima_di_turn_started_non_chiude_il_turno() {
	let p = trascrizione_cambiata("g", "conversazione.jsonl", |r| {
		let i_ciao = r.iter().position(|l| l.contains("\"turn/start\"") && l.contains("\"text\":\"ciao\"")).unwrap();
		let vecchio = r[i_ciao..].iter().find(|l| l.contains("\"turn/completed\"")).unwrap().clone();
		let i_azioni = r.iter().position(|l| l.contains("\"turn/start\"") && l.contains("PROVA-AZIONI")).unwrap();
		let i_iniziato = i_azioni + r[i_azioni..].iter().position(|l| l.contains("\"turn/started\"")).unwrap();
		r.insert(i_iniziato, vecchio);
	});
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "PROVA-AZIONI"), a).await.unwrap();
	fino_all_uscita(&r).await;
	let m = metodi(&r);
	assert_eq!(m.iter().filter(|x| *x == "turn/completed").count(), 1, "{m:?}");
	assert!(m.contains(&"item/started".to_string()), "il turno è stato chiuso prima del suo lavoro: {m:?}");
	s.chiudi_e_attendi("prov").await;
}

/// (i) due messaggi in fila e «Ferma»: si ferma il turno di adesso e quello che stava aspettando; mai due turn/start in volo,
/// un'uscita a testa.
#[tokio::test]
async fn i_ferma_vale_per_il_turno_di_adesso_e_per_quelli_in_fila() {
	let dir = cartella("i");
	let registro = dir.join("richieste.jsonl");
	let s = Arc::new(Sessioni::default());
	let env = vec![("RIPRODUCI_REGISTRO".to_string(), registro.to_string_lossy().into_owned())];
	let mut m1 = messaggio(&fixture("conversazione.jsonl"), "prov", false, "PROVA-LENTO 20");
	m1.envs = env.clone();
	let mut m2 = messaggio(&fixture("conversazione.jsonl"), "prov", false, "dopo il ferma");
	m2.envs = env.clone();
	let (a1, r1) = ascolto();
	let (a2, r2) = ascolto();
	s.invia(m1, a1).await.unwrap();
	let s2 = s.clone();
	let secondo = tokio::spawn(async move { s2.invia(m2, a2).await });
	tokio::time::sleep(Duration::from_millis(50)).await;
	s.ferma("prov");
	secondo.await.unwrap().unwrap();
	fino_all_uscita(&r1).await;
	fino_all_uscita(&r2).await;
	assert_eq!(uscite(&r1).len(), 1);
	assert_eq!(uscite(&r2).len(), 1);
	assert_eq!(ricevute(&registro, "turn/start").len(), 1, "il messaggio in fila è partito lo stesso");
	s.chiudi_e_attendi("prov").await;
}

/// Due invii insieme senza processo: uno solo si accende, il secondo aspetta in fila.
#[tokio::test]
async fn due_invii_insieme_un_solo_app_server_e_in_fila() {
	let dir = cartella("insieme");
	let registro = dir.join("richieste.jsonl");
	let s = Sessioni::default();
	let env = vec![("RIPRODUCI_REGISTRO".to_string(), registro.to_string_lossy().into_owned())];
	let mut m1 = messaggio(&fixture("conversazione.jsonl"), "prov", false, "ciao");
	m1.envs = env.clone();
	let mut m2 = messaggio(&fixture("conversazione.jsonl"), "prov", false, "PROVA-AZIONI");
	m2.envs = env.clone();
	let (a1, r1) = ascolto();
	let (a2, r2) = ascolto();
	let (e1, e2) = tokio::join!(s.invia(m1, a1), s.invia(m2, a2));
	assert!(e1.is_ok() && e2.is_ok());
	fino_all_uscita(&r1).await;
	fino_all_uscita(&r2).await;
	assert_eq!(ricevute(&registro, "initialize").len(), 1);
	assert_eq!(ricevute(&registro, "turn/start").len(), 2);
	s.chiudi_e_attendi("prov").await;
}

// ── la prova di forza ──

/// 200 sequenze casuali di Invia, Ferma, Chiudi, morte del processo e notifiche tardive, contro il finto con stato. Dalla
/// revisione di e140c64 anche: turn/start senza risposta, un turno senza turn/started, lo stdout chiuso col processo vivo,
/// le immagini di ogni messaggio; da quella di e8b6e57: turn/start rifiutato, un turno finito prima della risposta a
/// turn/start, e i messaggi rinviati a `exec` che non partono mai insieme; da quella di 98676de: la risposta senza l'id del
/// turno, il turno finito prima di una risposta d'errore, e i rinvii fermati da «Ferma» o dalla chat lasciata. Le invarianti: mai due turn/start in volo nello stesso thread (lo controlla il finto),
/// ogni turno partito per la pagina riceve esattamente UN'uscita, nessun processo resta acceso, nessuna cartella di
/// immagini resta.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn prova_di_forza_200_sequenze() {
	let dir = cartella("forza");
	let mut compiti = Vec::new();
	let permessi = Arc::new(tokio::sync::Semaphore::new(8));
	for seme in 0..200u64 {
		let dir = dir.join(seme.to_string());
		std::fs::create_dir_all(&dir).unwrap();
		let permessi = permessi.clone();
		compiti.push(tokio::spawn(async move {
			let _p = permessi.acquire().await.unwrap();
			una_sequenza(seme, &dir).await
		}));
	}
	let mut errori = Vec::new();
	for c in compiti {
		if let Err(e) = c.await.unwrap() {
			errori.push(e);
		}
	}
	assert!(errori.is_empty(), "{} sequenze su 200 hanno rotto un'invariante:\n{}", errori.len(), errori.join("\n"));
}

async fn una_sequenza(seme: u64, dir: &Path) -> Result<(), String> {
	let mut stato = seme.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
	let mut caso = move |n: u64| {
		stato = stato.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
		(stato >> 33) % n
	};
	let violazioni = dir.join("violazioni");
	let pids = dir.join("pid");
	let s = Arc::new(Sessioni::default());
	let mut turni: Vec<(Righe, tokio::task::JoinHandle<Result<(), Ripiego>>)> = Vec::new();
	let mut ripieghi = HashSet::new();
	let passi = 3 + caso(8);
	for _ in 0..passi {
		match caso(10) {
			0..=4 => {
				let testo = match caso(38) {
					0..=9 => "LENTO",
					10..=12 => "SENZA-STARTED",
					13 => "CHIUDI-STDOUT",
					14 => "MUTO",
					15 | 16 => "ERRORE",
					17 | 18 => "COMPLETO-PRESTO",
					19 | 20 => "COMPLETO-ERRORE",
					21 | 22 => "SENZA-ID",
					_ => "ciao",
				};
				let mut m = messaggio(Path::new("-"), "prov", false, testo);
				m.args = vec![fixture("finto-app-server.mjs").to_string_lossy().into_owned()];
				// un app-server «non partito» (ucciso mentre si accendeva) vale per la sua sequenza, non per le altre
				m.versione = Some(format!("forza-{seme}"));
				m.envs = vec![
					("FINTO_VIOLAZIONI".into(), violazioni.to_string_lossy().into_owned()),
					("FINTO_PID".into(), pids.to_string_lossy().into_owned()),
				];
				if caso(4) == 0 {
					m.istruzioni = format!("altre {}", caso(2));
				}
				// le immagini del messaggio, nella sua cartella: a turno finito non devono restare
				let allegati = dir.join(format!("allegati-{}", turni.len()));
				std::fs::create_dir_all(&allegati).unwrap();
				std::fs::write(allegati.join("immagine-1.png"), b"x").unwrap();
				m.allegati = Some(allegati);
				let (a, r) = ascolto();
				let s2 = s.clone();
				turni.push((r, tokio::spawn(async move { s2.invia(m, a).await })));
			}
			5 | 6 => {
				// come `agent_interrupt`
				s.ferma("prov");
			}
			7 => {
				// come `agent_stop`
				s.chiudi("prov");
			}
			8 => {
				// la morte del processo
				if let Some(pid) = s.pid("prov") {
					// SAFETY: un segnale al finto acceso da questa prova.
					unsafe { libc::kill(pid as i32, libc::SIGKILL) };
				}
			}
			_ => tokio::time::sleep(Duration::from_millis(caso(40))).await,
		}
		tokio::time::sleep(Duration::from_millis(caso(15))).await;
	}
	// alla fine si ferma tutto (un LENTO in volo) e si lascia la chat
	s.ferma("prov");
	for (i, (_, h)) in turni.iter_mut().enumerate() {
		match tokio::time::timeout(Duration::from_secs(20), h).await {
			Ok(Ok(Ok(()))) => {}
			// il processo ucciso mentre si accendeva: il messaggio che l'apriva va a `exec`, e l'attore non gli manda niente
			// (quelli in fila dietro di lui ricevono la loro uscita, non partiti o fermati)
			Ok(Ok(Err(_))) => {
				ripieghi.insert(i);
			}
			Ok(Err(e)) => return Err(format!("seme {seme}: {e}")),
			Err(_) => return Err(format!("seme {seme}: un invio non è mai tornato")),
		}
	}
	tokio::time::sleep(Duration::from_millis(700)).await;
	s.chiudi_e_attendi("prov").await;
	tokio::time::sleep(Duration::from_millis(100)).await;
	for (i, (r, _)) in turni.iter().enumerate() {
		let n = uscite(r).len();
		let attese = if ripieghi.contains(&i) { 0 } else { 1 };
		if n != attese {
			return Err(format!("seme {seme}: il turno {i} ha ricevuto {n} uscite: {:?}", r.lock().unwrap()));
		}
	}
	let v = std::fs::read_to_string(&violazioni).unwrap_or_default();
	if !v.trim().is_empty() {
		return Err(format!("seme {seme}: {v}"));
	}
	for pid in std::fs::read_to_string(&pids).unwrap_or_default().lines().filter_map(|l| l.parse::<u32>().ok()) {
		// spento senza aspettare: gli si danno due secondi per uscire
		for _ in 0..100 {
			if !vivo(pid) {
				break;
			}
			tokio::time::sleep(Duration::from_millis(20)).await;
		}
		if vivo(pid) {
			return Err(format!("seme {seme}: il processo {pid} è rimasto acceso"));
		}
	}
	if s.quante() != 0 {
		return Err(format!("seme {seme}: l'attore non se n'è andato"));
	}
	for i in 0..turni.len() {
		if dir.join(format!("allegati-{i}")).exists() {
			return Err(format!("seme {seme}: le immagini del turno {i} sono rimaste"));
		}
	}
	Ok(())
}

// ── la revisione di e140c64 ──

/// A (revisione di eb8b28c): col ripiego va a `exec` solo il messaggio che apriva il processo; quello in fila dietro di lui
/// non parte: riceve la riga del turno non partito con il perché e la sua uscita.
#[cfg(unix)]
#[tokio::test]
async fn col_ripiego_il_messaggio_in_fila_non_parte() {
	let s = Arc::new(Sessioni::default());
	let fallisce = |testo: &str| {
		let mut m = messaggio(&fixture("conversazione.jsonl"), "prov", false, testo);
		m.programma = "sh".into();
		m.args = vec!["-c".into(), "sleep 0.5; exit 1".into()];
		m.versione = Some("t-ripiego-in-fila".into());
		m
	};
	let (a1, r1) = ascolto();
	let (a2, r2) = ascolto();
	let s1 = s.clone();
	let primo = tokio::spawn(async move { s1.invia(fallisce("ciao"), a1).await });
	tokio::time::sleep(Duration::from_millis(100)).await;
	let secondo = s.invia(fallisce("ancora"), a2).await;
	let ripiego = primo.await.unwrap().expect_err("il messaggio che apriva il processo va a exec");
	assert!(secondo.is_ok(), "il messaggio in fila è andato a exec");
	assert!(r1.lock().unwrap().is_empty());
	assert_eq!(uscite(&r2), vec![(None, None)]);
	let non_partito = r2
		.lock()
		.unwrap()
		.iter()
		.any(|l| matches!(l, AgentLine::Stdout { line } if line.contains(&ripiego.0)));
	assert!(non_partito, "il messaggio in fila non dice perché non è partito: {:?}", r2.lock().unwrap());
	assert_eq!(s.quante(), 0);
}

/// 3: turn/start senza risposta entro il tempo: il processo si spegne (e esce), il messaggio dopo riprende il thread in uno
/// nuovo; Codex non può far partire il turno dopo che la pagina l'ha dato per non partito.
#[cfg(unix)]
#[tokio::test]
async fn turn_start_senza_risposta_spegne_il_processo() {
	let p = trascrizione_cambiata("senza-risposta", "conversazione.jsonl", |r| {
		let i = r.iter().position(|l| l.contains("\"turn/start\"") && l.contains("PROVA-AZIONI")).unwrap();
		let fine = i + 1 + r[i + 1..].iter().position(|l| l.starts_with("{\"dir\":\">\"")).unwrap();
		r.drain(i + 1..fine);
		r.extend(std::fs::read_to_string(fixture("ripresa.jsonl")).unwrap().lines().map(str::to_string));
	});
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	let vecchio = s.pid("prov").unwrap();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "PROVA-AZIONI"), a).await.unwrap();
	fino_all_uscita(&r).await;
	assert!(!vivo(vecchio), "turn/start senza risposta: il processo è rimasto acceso");
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ancora qui?"), a).await.unwrap();
	fino_all_uscita(&r).await;
	assert_eq!(uscite(&r), vec![(Some(0), Some(thread_registrato()))]);
	s.chiudi_e_attendi("prov").await;
}

/// 4: senza turn/started (o con turn/started perso) il turno ha l'id dalla risposta di turn/start, e finisce.
#[tokio::test]
async fn l_id_del_turno_arriva_anche_dalla_risposta_di_turn_start() {
	let p = trascrizione_cambiata("senza-started", "conversazione.jsonl", |r| {
		let i = r.iter().position(|l| l.contains("\"turn/start\"") && l.contains("\"text\":\"ciao\"")).unwrap();
		let j = i + r[i..].iter().position(|l| l.contains("\"turn/started\"")).unwrap();
		r.remove(j);
	});
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	assert_eq!(uscite(&r), vec![(Some(0), Some(thread_registrato()))]);
	assert!(metodi(&r).contains(&"turn/completed".to_string()));
	s.chiudi_e_attendi("prov").await;
}

/// 5: lo stdout si chiude ma il processo resta vivo: si spegne (con l'albero) invece di restare acceso da solo.
#[cfg(unix)]
#[tokio::test]
async fn stdout_chiuso_col_processo_vivo_lo_spegne() {
	let dir = cartella("stdout-chiuso");
	let file_pid = dir.join("pid");
	let s = Sessioni::default();
	let mut m = messaggio(&fixture("conversazione.jsonl"), "prov", false, "ciao");
	m.programma = "sh".into();
	m.args = vec!["-c".into(), format!("echo $$ > '{}'; exec 1>&-; exec sleep 30", file_pid.display())];
	m.versione = Some("t-stdout-chiuso".into());
	let (a, _r) = ascolto();
	assert!(s.invia(m, a).await.is_err());
	let pid: u32 = std::fs::read_to_string(&file_pid).unwrap().trim().parse().unwrap();
	for _ in 0..100 {
		if !vivo(pid) {
			break;
		}
		tokio::time::sleep(Duration::from_millis(20)).await;
	}
	assert!(!vivo(pid), "il processo con lo stdout chiuso è rimasto acceso");
}

// ── la revisione di e8b6e57 ──

/// 2: una risposta d'errore vera a turn/start (il turno non parte) non spegne il processo della chat.
#[tokio::test]
async fn un_errore_vero_di_turn_start_non_spegne_il_processo() {
	let p = fixture("conversazione.jsonl");
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	let pid = s.pid("prov");
	let (a, r) = ascolto();
	// un testo che la trascrizione non ha: il finto risponde con un errore JSON-RPC
	s.invia(messaggio(&p, "prov", false, "non registrato"), a).await.unwrap();
	fino_all_uscita(&r).await;
	assert_eq!(uscite(&r), vec![(None, Some(thread_registrato()))]);
	assert_eq!(s.pid("prov"), pid, "un errore vero di turn/start ha spento il processo");
	s.chiudi_e_attendi("prov").await;
}

/// 3: un turn/completed arrivato prima della risposta a turn/start (e senza turn/started): si tiene da parte finché la
/// risposta dà l'id, e l'uscita porta il thread.
#[tokio::test]
async fn un_turn_completed_prima_della_risposta_aspetta_l_id() {
	let p = trascrizione_cambiata("completo-presto", "conversazione.jsonl", |r| {
		let i = r.iter().position(|l| l.contains("\"turn/start\"") && l.contains("\"text\":\"ciao\"")).unwrap();
		let fine = i + 1 + r[i + 1..].iter().position(|l| l.starts_with("{\"dir\":\">\"")).unwrap();
		let mut turno: Vec<String> = r.drain(i + 1..fine).collect();
		turno.retain(|l| !l.contains("\"turn/started\""));
		let k = turno.iter().position(|l| l.contains("\"turn/completed\"")).unwrap();
		let completo = turno.remove(k);
		let risposta = turno.iter().position(|l| l.contains("\"result\":{\"turn\"")).unwrap();
		// e la risposta arriva tardi, dopo la grazia della fine del turno
		turno.insert(risposta, "{\"dir\":\"pausa\",\"ms\":900}".to_string());
		turno.insert(risposta, completo);
		for (j, l) in turno.into_iter().enumerate() {
			r.insert(i + 1 + j, l);
		}
	});
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	assert_eq!(uscite(&r), vec![(Some(0), Some(thread_registrato()))]);
	s.chiudi_e_attendi("prov").await;
}

// ── la revisione di 98676de ──

/// La risposta a turn/start del turno: la riga e il suo id JSON-RPC.
fn la_risposta(turno: &[String]) -> usize {
	turno.iter().position(|l| l.contains("\"result\":{\"turn\"")).unwrap()
}

/// 1: col ripiego, un messaggio in fila che ha avuto «Ferma» non va a exec: riceve la sua uscita (fermato).
#[cfg(unix)]
#[tokio::test]
async fn col_ripiego_un_messaggio_fermato_non_va_a_exec() {
	let s = Arc::new(Sessioni::default());
	let fallisce = |testo: &str| {
		let mut m = messaggio(&fixture("conversazione.jsonl"), "prov", false, testo);
		m.programma = "sh".into();
		m.args = vec!["-c".into(), "sleep 0.5; exit 1".into()];
		m.versione = Some("t-ripiego-fermato".into());
		m
	};
	let (a1, _r1) = ascolto();
	let (a2, r2) = ascolto();
	let s1 = s.clone();
	let primo = tokio::spawn(async move { s1.invia(fallisce("primo"), a1).await });
	tokio::time::sleep(Duration::from_millis(100)).await;
	let s2 = s.clone();
	let secondo = tokio::spawn(async move { s2.invia(fallisce("secondo"), a2).await });
	tokio::time::sleep(Duration::from_millis(50)).await;
	s.ferma("prov");
	let _ = primo.await.unwrap();
	assert!(secondo.await.unwrap().is_ok(), "il messaggio fermato è andato a exec");
	assert_eq!(uscite(&r2).len(), 1);
}

/// B (revisione di eb8b28c): la risposta a turn/start senza l'id del turno è un errore di protocollo: il turno non parte, il
/// processo si spegne (ed esce), il messaggio dopo riprende il thread in uno nuovo.
#[cfg(unix)]
#[tokio::test]
async fn una_risposta_senza_id_e_un_turno_non_partito() {
	let p = trascrizione_cambiata("senza-id", "conversazione.jsonl", |r| {
		let i = r.iter().position(|l| l.contains("\"turn/start\"") && l.contains("PROVA-AZIONI")).unwrap();
		let fine = i + 1 + r[i + 1..].iter().position(|l| l.starts_with("{\"dir\":\">\"")).unwrap();
		let turno: Vec<String> = r.drain(i + 1..fine).collect();
		// del turno resta solo la risposta, senza l'id
		let mut v: Value = serde_json::from_str(&turno[la_risposta(&turno)]).unwrap();
		v["msg"]["result"] = json!({});
		r.insert(i + 1, v.to_string());
		r.extend(std::fs::read_to_string(fixture("ripresa.jsonl")).unwrap().lines().map(str::to_string));
	});
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	let vecchio = s.pid("prov").unwrap();
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "PROVA-AZIONI"), a).await.unwrap();
	fino_all_uscita(&r).await;
	assert_eq!(uscite(&r), vec![(None, Some(thread_registrato()))], "il turno senza id non è «non partito»");
	assert!(r.lock().unwrap().iter().any(|l| matches!(l, AgentLine::Stdout { line } if line.contains("turn/start"))));
	assert!(!vivo(vecchio), "una risposta senza id: il processo è rimasto acceso");
	let (a, r) = ascolto();
	s.invia(messaggio(&p, "prov", false, "ancora qui?"), a).await.unwrap();
	fino_all_uscita(&r).await;
	assert_eq!(uscite(&r), vec![(Some(0), Some(thread_registrato()))]);
	assert_ne!(s.pid("prov"), Some(vecchio));
	s.chiudi_e_attendi("prov").await;
}

// ── il server MCP di Reasonance prima del primo turno (giro intero della 2.3.0) ──

/// La conversazione vera con l'avvio del server MCP subito dopo `thread/start`, come fa Codex: `starting`, poi (dopo
/// `pausa` ms, se `pronto`) `ready`. Ciò che il finto riceve e scrive, in ordine, va nel diario.
fn con_l_mcp_lento(nome: &str, pausa: u64, pronto: bool) -> (PathBuf, PathBuf) {
	let p = trascrizione_cambiata(nome, "conversazione.jsonl", |r| {
		let stato = |r: &[String], s: &str| r.iter().position(|l| l.contains("mcpServer/startupStatus/updated") && l.contains(s)).unwrap();
		let i = stato(r, "\"ready\"");
		let pronta = r.remove(i);
		let i = stato(r, "\"starting\"");
		let avvio = r.remove(i);
		let dopo_thread = 1 + r.iter().position(|l| l.contains("\"result\":{\"thread\"")).unwrap();
		let mut nuove = vec![avvio, format!("{{\"dir\":\"pausa\",\"ms\":{pausa}}}")];
		if pronto {
			nuove.push(pronta);
		}
		for (j, l) in nuove.into_iter().enumerate() {
			r.insert(dopo_thread + j, l);
		}
	});
	let diario = p.with_file_name("diario.jsonl");
	(p, diario)
}

fn col_mcp(p: &Path, diario: &Path, testo: &str) -> Richiesta {
	let mut m = messaggio(p, "prov", false, testo);
	m.mcp_url = Some("http://127.0.0.1:1/mcp".into());
	m.envs = vec![("RIPRODUCI_DIARIO".into(), diario.to_string_lossy().into_owned())];
	m
}

fn diario(d: &Path) -> Vec<String> {
	std::fs::read_to_string(d)
		.unwrap_or_default()
		.lines()
		.filter_map(|l| serde_json::from_str::<Value>(l).ok())
		.map(|v| format!("{} {} {}", v["dir"].as_str().unwrap_or(""), v["method"].as_str().unwrap_or(""), v["status"].as_str().unwrap_or("")))
		.collect()
}

fn registri(r: &Righe) -> usize {
	r.lock().unwrap().iter().filter(|l| matches!(l, AgentLine::Registro { .. })).count()
}

/// Il server MCP di Reasonance è lento a collegarsi (a macchina carica): il primo `turn/start` del processo parte quando
/// Codex dice che è pronto, non prima (Codex da solo aspetta circa un secondo, poi comincia senza gli strumenti).
#[tokio::test]
async fn il_primo_turno_aspetta_il_server_mcp_di_reasonance() {
	let (p, d) = con_l_mcp_lento("mcp-lento", 800, true);
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(col_mcp(&p, &d, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	let righe = diario(&d);
	let pronto = righe.iter().position(|l| l == "< mcpServer/startupStatus/updated ready").expect("il finto non l'ha scritto");
	let turno = righe.iter().position(|l| l.starts_with("> turn/start")).expect("turn/start non è partito");
	assert!(pronto < turno, "turn/start è partito prima che il server MCP fosse pronto: {righe:?}");
	assert_eq!(registri(&r), 0, "nessun avviso: il server è arrivato in tempo");
	assert_eq!(uscite(&r), vec![(Some(0), Some(thread_registrato()))]);
	s.chiudi_e_attendi("prov").await;
}

/// Il server MCP non dice mai di essere pronto: il turno parte lo stesso dopo `ATTESA_MCP`, e il registro lo dice.
#[tokio::test]
async fn senza_il_server_mcp_il_turno_parte_dopo_il_tetto_e_lo_scrive() {
	let (p, d) = con_l_mcp_lento("mcp-mai", 0, false);
	let s = Sessioni::default();
	let (a, r) = ascolto();
	let prima = std::time::Instant::now();
	s.invia(col_mcp(&p, &d, "ciao"), a).await.unwrap();
	fino_all_uscita(&r).await;
	assert!(prima.elapsed() >= ATTESA_MCP);
	assert_eq!(registri(&r), 1);
	assert_eq!(uscite(&r), vec![(Some(0), Some(thread_registrato()))]);
	s.chiudi_e_attendi("prov").await;
}

/// «Ferma» mentre si aspetta il server MCP: il turno non parte e riceve subito la sua uscita, senza aspettare il tetto.
#[tokio::test]
async fn ferma_mentre_si_aspetta_il_server_mcp_non_aspetta() {
	let (p, d) = con_l_mcp_lento("mcp-ferma", 0, false);
	let s = Arc::new(Sessioni::default());
	let (a, r) = ascolto();
	let prima = std::time::Instant::now();
	let s2 = s.clone();
	let m = col_mcp(&p, &d, "ciao");
	let invio = tokio::spawn(async move { s2.invia(m, a).await });
	tokio::time::sleep(Duration::from_millis(400)).await;
	s.ferma("prov");
	invio.await.unwrap().unwrap();
	fino_all_uscita(&r).await;
	assert!(prima.elapsed() < ATTESA_MCP, "«Ferma» ha aspettato il server MCP");
	assert_eq!(uscite(&r).len(), 1);
	assert!(!diario(&d).iter().any(|l| l.starts_with("> turn/start")), "il turno fermato è partito");
	s.chiudi_e_attendi("prov").await;
}

// ── #354: i limiti letti a parte non accendono un secondo app-server sullo stesso account ──

/// Con la chat accesa per un account, `cli_limiti` non ne accende un altro sulla stessa casa (due `codex app-server` sullo stesso `CODEX_HOME`
/// possono rinnovare l'accesso insieme, e il secondo invalida il primo): i limiti li dice già la chat. Per un altro account, o senza chat, si
/// legge come prima. Spenta la chat, di nuovo.
#[tokio::test]
async fn i_limiti_non_accendono_un_secondo_app_server_dove_la_chat_e_accesa() {
	let p = fixture("conversazione.jsonl");
	let s = Sessioni::default();
	assert!(!s.account_vivo(""), "nessuna chat, nessun account vivo");

	// la chat dell'account A, con la sua casa
	let casa_a = ("CODEX_HOME".to_string(), "/tmp/reasonance-354-casa-a".to_string());
	let mut m = messaggio(&p, "prov", false, "ciao");
	m.envs = vec![casa_a.clone()];
	let (a, r) = ascolto();
	s.invia(m, a).await.unwrap();
	fino_all_uscita(&r).await;
	assert!(s.account_vivo("/tmp/reasonance-354-casa-a"));
	assert!(!s.account_vivo(""), "l'account di sempre non è quello della chat");
	assert!(!s.account_vivo("/tmp/reasonance-354-casa-b"));

	// i limiti dell'account A: niente secondo processo (il finto non scrive il suo pid), niente da dire
	let (programma, args, mut envs, d) = crate::limiti_codex::tests::finto("senza-secondo", "limiti");
	envs.push(casa_a.clone());
	let r1 = crate::limiti_codex::leggi_se_libero(&s, &programma, &args, &envs).await;
	assert_eq!(r1, Ok(None), "la chat accesa dice già i limiti");
	assert!(!d.join("pid").exists(), "è partito un secondo app-server sull'account della chat");

	// l'account B non ha chat: si legge, e il processo parte
	let (programma, args, mut envs, d) = crate::limiti_codex::tests::finto("altro-account", "limiti");
	envs.push(("CODEX_HOME".to_string(), "/tmp/reasonance-354-casa-b".to_string()));
	let r2 = crate::limiti_codex::leggi_se_libero(&s, &programma, &args, &envs).await.unwrap();
	assert!(r2.is_some(), "l'altro account si legge");
	assert!(d.join("pid").exists());

	// la chat spenta: l'account A è libero, e si legge
	s.chiudi_e_attendi("prov").await;
	assert!(!s.account_vivo("/tmp/reasonance-354-casa-a"));
	let (programma, args, mut envs, d) = crate::limiti_codex::tests::finto("dopo-la-chat", "limiti");
	envs.push(casa_a);
	let r3 = crate::limiti_codex::leggi_se_libero(&s, &programma, &args, &envs).await.unwrap();
	assert!(r3.is_some(), "senza la chat l'account si legge");
	assert!(d.join("pid").exists());
}

// ── #396: un messaggio scritto mentre Codex lavora ──

/// Un messaggio per il finto app-server con stato (`finto-app-server.mjs`), con il file dove scrive i `turn/steer` che riceve.
fn messaggio_al_finto(chiave: &str, testo: &str, steer: Option<&Path>) -> Richiesta {
	let mut m = messaggio(Path::new("-"), chiave, false, testo);
	m.args = vec![fixture("finto-app-server.mjs").to_string_lossy().into_owned()];
	m.versione = Some(format!("steer-{chiave}"));
	m.envs = steer.map(|f| vec![("FINTO_STEER".into(), f.to_string_lossy().into_owned())]).unwrap_or_default();
	m
}

fn steer_di(testo: &str) -> Steer {
	Steer { testo: testo.into(), immagini: vec![], allegati: None }
}

async fn fino_a_che(cosa: &str, mut f: impl FnMut() -> bool) {
	for _ in 0..300 {
		if f() {
			return;
		}
		tokio::time::sleep(Duration::from_millis(20)).await;
	}
	panic!("non è successo: {cosa}");
}

/// `turn/steer` fa entrare il messaggio nel turno in corso: l'app-server riceve il turno di adesso, il messaggio entra come `userMessage` nelle
/// righe del TURNO IN CORSO (non apre un turno), e il turno finisce una volta sola.
#[cfg(unix)]
#[tokio::test]
async fn il_messaggio_scritto_mentre_lavora_entra_nel_turno_in_corso() {
	let dir = cartella("steer");
	let registro = dir.join("steer.jsonl");
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio_al_finto("steer", "LENTO", Some(&registro)), a).await.unwrap();
	// l'id del turno di adesso lo sa l'attore (risposta a turn/start)
	let esito = s.steer("steer", Steer { testo: "cambia il piano".into(), immagini: vec!["/a.png".into()], allegati: None }).await.unwrap();
	assert_eq!(esito, EsitoSteer::Preso);
	let ricevuti = ricevute(&registro, "turn/steer");
	assert!(ricevuti.is_empty(), "ricevute() legge i metodi, non i parametri: {ricevuti:?}");
	let params: Vec<Value> = std::fs::read_to_string(&registro)
		.unwrap()
		.lines()
		.map(|l| serde_json::from_str(l).unwrap())
		.collect();
	assert_eq!(params.len(), 1);
	assert_eq!(params[0]["expectedTurnId"].as_str().map(str::len), Some(36), "l'id del turno di adesso: {params:?}");
	assert_eq!(params[0]["input"][0], testo_utente("cambia il piano"));
	assert_eq!(params[0]["input"][1], immagine_locale("/a.png"));
	// il messaggio compare nelle righe del turno (come lo `userMessage` che il server manda), e il turno non è finito
	fino_a_che("lo userMessage nelle righe del turno", || format!("{:?}", r.lock().unwrap()).contains("cambia il piano")).await;
	assert!(uscite(&r).is_empty(), "il turno continua: {:?}", r.lock().unwrap());
	// «Ferma» chiude quel turno, una volta sola
	assert!(s.ferma("steer"));
	fino_all_uscita(&r).await;
	assert_eq!(uscite(&r).len(), 1);
	s.chiudi_e_attendi("steer").await;
}

/// Senza un turno a cui darlo (appena finito, o mai partito) l'app-server rifiuta con `-32600` e il nucleo dice «nessun turno»: la pagina
/// manda il messaggio come un turno nuovo.
#[cfg(unix)]
#[tokio::test]
async fn senza_un_turno_il_messaggio_non_entra() {
	let dir = cartella("steer-senza");
	let registro = dir.join("steer.jsonl");
	let s = Sessioni::default();
	// nessuna chat: nessun attore
	assert_eq!(s.steer("mai-vista", steer_di("ciao")).await.unwrap(), EsitoSteer::NessunTurno);
	let (a, r) = ascolto();
	s.invia(messaggio_al_finto("steer-senza", "ciao", Some(&registro)), a).await.unwrap();
	fino_all_uscita(&r).await;
	// il turno è finito (c'è già l'uscita): niente da cui entrare, e al server non arriva nemmeno la richiesta
	assert_eq!(s.steer("steer-senza", steer_di("tardi")).await.unwrap(), EsitoSteer::NessunTurno);
	assert!(!registro.exists(), "nessun turn/steer scritto: {:?}", std::fs::read_to_string(&registro));
	s.chiudi_e_attendi("steer-senza").await;
}

/// Un turno fermato non riceve più messaggi: la persona ha premuto «Ferma», il messaggio dopo è un turno nuovo.
#[cfg(unix)]
#[tokio::test]
async fn un_turno_fermato_non_prende_il_messaggio() {
	let dir = cartella("steer-fermato");
	let registro = dir.join("steer.jsonl");
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio_al_finto("steer-fermato", "LENTO", Some(&registro)), a).await.unwrap();
	assert!(s.ferma("steer-fermato"));
	assert_eq!(s.steer("steer-fermato", steer_di("dopo il fermo")).await.unwrap(), EsitoSteer::NessunTurno);
	assert!(!registro.exists() || std::fs::read_to_string(&registro).unwrap().is_empty());
	fino_all_uscita(&r).await;
	s.chiudi_e_attendi("steer-fermato").await;
}

/// Gli eventi si attribuiscono per `turnId`: «Ferma e manda ora». Il turno fermato ha un comando che finisce comunque, 300 ms dopo, col
/// `turnId` vecchio; intanto è già partito il turno nuovo. Quel `item/completed` non deve arrivare a chi ascolta il turno nuovo.
#[cfg(unix)]
#[tokio::test]
async fn l_evento_tardivo_del_turno_fermato_non_finisce_nel_turno_nuovo() {
	let s = Sessioni::default();
	let (a1, r1) = ascolto();
	s.invia(messaggio_al_finto("tardivo", "LENTO-COMANDO", None), a1).await.unwrap();
	fino_a_che("il comando in corso", || format!("{:?}", r1.lock().unwrap()).contains("sleep 4")).await;
	// «Ferma e manda ora»: ferma e, subito, il messaggio nuovo (in fila: parte quando il primo turno è chiuso)
	assert!(s.ferma("tardivo"));
	let (a2, r2) = ascolto();
	s.invia(messaggio_al_finto("tardivo", "LENTO", None), a2).await.unwrap();
	// il turno nuovo è in corso e il comando vecchio finisce dopo (1200 ms: oltre la grazia del turno fermato, dentro il turno nuovo)
	tokio::time::sleep(Duration::from_millis(1900)).await;
	fino_all_uscita(&r1).await;
	let t1 = format!("{:?}", r1.lock().unwrap());
	let t2 = format!("{:?}", r2.lock().unwrap());
	assert!(!t2.contains("TARDIVO") && !t2.contains("sleep 4"), "l'evento del turno vecchio è finito nel turno nuovo: {t2}");
	assert!(uscite(&r2).is_empty(), "il turno nuovo è ancora in corso: {t2}");
	// e non è nemmeno arrivato al turno vecchio, che era già chiuso: solo nel log
	assert!(!t1.contains("TARDIVO"), "{t1}");
	assert!(t1.contains("interrupted"), "il turno fermato si è chiuso fermato: {t1}");
	s.ferma("tardivo");
	fino_all_uscita(&r2).await;
	s.chiudi_e_attendi("tardivo").await;
}

#[test]
fn una_notifica_di_un_altro_turno_si_riconosce_dal_suo_turn_id() {
	let nessuno = HashSet::new();
	let p = json!({ "threadId": "t", "turnId": "vecchio" });
	assert!(estraneo_al_turno(Some(&p), Some("nuovo"), &nessuno));
	assert!(!estraneo_al_turno(Some(&p), Some("vecchio"), &nessuno));
	// finché l'id del turno di adesso non si sa, la riga passa come prima
	assert!(!estraneo_al_turno(Some(&p), None, &nessuno));
	// senza `turnId` (thread/started, turn/started: l'id è dentro `turn`) non c'è niente da confrontare
	assert!(!estraneo_al_turno(Some(&json!({ "threadId": "t", "turn": { "id": "x" } })), Some("nuovo"), &nessuno));
	assert!(!estraneo_al_turno(None, Some("nuovo"), &nessuno));
}

/// Fra `turn/start` del turno nuovo e la risposta che ne porta l'id il turno di adesso non ha un id: la notifica di un turno già finito (`finiti`) è comunque
/// estranea, e non entra nel turno nuovo (#396, rilievo a mano della revisione).
#[test]
fn prima_che_il_turno_nuovo_abbia_il_suo_id_si_scartano_le_notifiche_dei_turni_finiti() {
	let finiti: HashSet<String> = ["vecchio".to_string()].into_iter().collect();
	let del_vecchio = json!({ "threadId": "t", "turnId": "vecchio" });
	let sconosciuto = json!({ "threadId": "t", "turnId": "altro" });
	assert!(estraneo_al_turno(Some(&del_vecchio), None, &finiti), "il turno finito, senza l'id del nuovo");
	// uno che non si sa se è finito passa come prima (potrebbe essere del turno nuovo)
	assert!(!estraneo_al_turno(Some(&sconosciuto), None, &finiti));
	// col turno nuovo che ha il suo id vale il confronto di prima
	assert!(estraneo_al_turno(Some(&del_vecchio), Some("nuovo"), &finiti));
}

/// `turn/steer` senza risposta dell'app-server: dopo il tempo massimo è un errore, e la pagina rimette il messaggio nel campo invece di aspettare per sempre (#396).
#[cfg(unix)]
#[tokio::test]
async fn un_turn_steer_senza_risposta_non_scade_da_solo_e_finisce_con_il_processo() {
	// #396, terzo giro: nessuna ipotesi a tempo. Lo steer resta aperto oltre il tempo massimo delle richieste interne (4 s nei test) e si risolve solo con la risposta, l'errore o la
	// fine del processo: un messaggio che l'app-server può ancora applicare non si dà per perso (né si cancellano le sue immagini)
	let dir = cartella("steer-muto");
	let registro = dir.join("steer.jsonl");
	let s = Sessioni::default();
	let (a, r) = ascolto();
	s.invia(messaggio_al_finto("steer-muto", "LENTO", Some(&registro)), a).await.unwrap();
	let attesa = tokio::time::timeout(Duration::from_secs(6), s.steer("steer-muto", steer_di("NON-RISPONDE"))).await;
	assert!(attesa.is_err(), "nessuna risposta: lo steer è ancora aperto, non è scaduto: {attesa:?}");
	// il turno intanto non è stato toccato
	assert!(uscite(&r).is_empty(), "il turno continua: {:?}", r.lock().unwrap());
	assert!(s.ferma("steer-muto"));
	fino_all_uscita(&r).await;
	s.chiudi_e_attendi("steer-muto").await;
}
