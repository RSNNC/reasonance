//! **Dev-server del progetto**: capire se ce n'è già uno acceso per questa chat, e come avviarlo.
//!
//! Il problema, dal collaudo: chiudi Reasonance, riapri, riprendi la chat — il server non c'è (o è
//! rimasto orfano). Per rivederlo dovevi **chiedere a Claude di riavviarlo**, bruciando 2-3
//! round-trip da ~24k token per una cosa che possiamo fare noi gratis.
//!
//! ## Come riconosciamo QUALE server è di QUESTO progetto
//! Non si indovina: un dev-server avviato nella cartella del progetto **ha quella cartella come
//! working directory**. Quindi: chi è in ascolto su loopback (`netstat2` → porta+PID) → la sua cwd
//! (`sysinfo`) → confronto con la cartella della chat. O combacia o no.
//!
//! Vale a prescindere da CHI l'ha avviato: l'agente, il nostro pulsante, **o tu da un tuo
//! terminale** — che è il caso che altrimenti ci sfuggirebbe.
//!
//! ## Nota su Windows (e perché non leggiamo la memoria a tutti)
//! Su Windows non c'è `/proc`: per la cwd di un altro processo `sysinfo` deve leggerne la memoria
//! (il PEB, via `ReadProcessMemory`). È una tecnica legittima (la usa Process Explorer) ma **alcuni
//! antivirus la segnalano**. Mitigazione: aggiorniamo la cwd **solo dei pochi PID realmente in
//! ascolto su loopback**, mai dell'intera tabella dei processi. E se la lettura fallisce, si
//! degrada in silenzio (nessun match) invece di rompersi.
//!
//! ## Perché NON assumiamo la porta
//! Vite, se la 5173 è occupata, **passa alla successiva da solo**. Dare per scontata una porta
//! sarebbe stato sbagliato: la porta la scopriamo (da chi è in ascolto, o dallo stdout del
//! processo che avviamo noi).

use crate::parola;
use std::path::{Path, PathBuf};

use netstat2::{AddressFamilyFlags, ProtocolFlags, ProtocolSocketInfo, TcpState};
use serde::Serialize;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

/// Un dev-server acceso che appartiene a una cartella di progetto.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DevServer {
    pub pid: u32,
    pub port: u16,
    /// URL su cui puntare il proxy dell'anteprima.
    pub url: String,
}

/// Comando suggerito per avviare il progetto: **mostrato all'utente e modificabile**, mai eseguito
/// di nascosto. «Sistemi diversi» è esattamente il posto dove queste euristiche si rompono.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedCommand {
    /// Es. `pnpm`, `npm`, `yarn`, `bun`.
    pub manager: String,
    /// Es. `dev`.
    pub script: String,
    /// La riga completa, pronta da mostrare: es. `pnpm dev`.
    pub command_line: String,
}

/// Host da usare per raggiungere un socket, **dal suo indirizzo di bind reale**.
///
/// ⚠️ NON usare `localhost`: risolve **sia** `127.0.0.1` **sia** `::1`. Se il dev-server ascolta
/// solo in IPv4 (tipico), il tentativo su `::1` fallisce → «error sending request», mentre noi lo
/// vedevamo acceso nella tabella dei socket. Bug reale, visto in collaudo. Usiamo l'indirizzo esatto.
fn host_for(local_addr: &str) -> &'static str {
    if local_addr.contains(':') && local_addr != "0.0.0.0" && !local_addr.starts_with("127.") {
        "[::1]" // il socket è IPv6 (::1 o ::)
    } else {
        "127.0.0.1"
    }
}

/// Porte in ascolto su **loopback**, col PID che le possiede e l'host per raggiungerle.
fn listening_loopback() -> Vec<(u32, u16, &'static str)> {
    let Ok(socks) = netstat2::get_sockets_info(
        AddressFamilyFlags::IPV4 | AddressFamilyFlags::IPV6,
        ProtocolFlags::TCP,
    ) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for s in socks {
        let ProtocolSocketInfo::Tcp(t) = &s.protocol_socket_info else {
            continue;
        };
        if t.state != TcpState::Listen {
            continue;
        }
        // Un dev-server è raggiungibile da loopback anche se ascolta su 0.0.0.0/::.
        let ip = t.local_addr.to_string();
        let loopback = ip.starts_with("127.") || ip == "::1" || ip == "0.0.0.0" || ip == "::";
        if !loopback {
            continue;
        }
        for pid in &s.associated_pids {
            out.push((*pid, t.local_port, host_for(&ip)));
        }
    }
    out
}

/// Le porte in ascolto tolte quelle del processo `noi` (Reasonance stessa): vedi `find_for_project`.
fn senza_reasonance(
    porte: Vec<(u32, u16, &'static str)>,
    noi: u32,
) -> Vec<(u32, u16, &'static str)> {
    porte.into_iter().filter(|(pid, _, _)| *pid != noi).collect()
}

/// La cwd di un processo è la cartella del progetto? `root` è già nella forma di `dunce::canonicalize`.
///
/// Prima il confronto diretto, che non tocca il disco; solo se non torna si prova `risolvi` (di norma
/// `dunce::canonicalize`) sulla cwd, per i modi di scrivere la stessa cartella che il sistema operativo può dare (su
/// Windows: maiuscole diverse, nome corto `PROGRA~1`, la forma verbatim `\\?\C:\…`). Se `risolvi` non riesce (`None`) la
/// risposta resta quella del confronto diretto: la normalizzazione è un ripiego e non può scartare ciò che il
/// confronto diretto riconosce. Separata da `find_for_project` perché si possa provare con percorsi scritti alla
/// maniera di Windows anche su Linux, dove un processo con quella cwd non esiste (#274).
fn stessa_cartella(cwd: &Path, root: &Path, risolvi: impl Fn(&Path) -> Option<PathBuf>) -> bool {
    cwd == root || risolvi(cwd).is_some_and(|risolta| risolta == root)
}

/// Il dev-server (se c'è) la cui **working directory** è la cartella del progetto.
///
/// `Some` = c'è già ed è suo: l'anteprima ci si può attaccare **subito, senza spendere un token e
/// senza avviare nulla**. `None` = non c'è → l'UI propone il pulsante «Avvia».
pub fn find_for_project(project_dir: &Path) -> Option<DevServer> {
    // ⚠️ NON `std::fs::canonicalize`: su Windows restituisce la forma verbatim (`\\?\C:\…`), mentre
    // la cwd che `sysinfo` legge dal PEB del processo è grezza (`C:\…`). Sono `Prefix` diversi, che
    // in Rust non sono mai uguali ⇒ il confronto qui sotto era SEMPRE falso e su Windows nessun
    // dev-server veniva riconosciuto, per nessuno (#274). `dunce` porta i due lati alla stessa
    // forma; su Unix è `std::fs::canonicalize` e non cambia nulla.
    let root = dunce::canonicalize(project_dir).ok()?;
    // ⚠️ Mai Reasonance stessa (#425, 17/12/2026). Chi apre l'app dal terminale dentro il progetto (`reasonance .`) le dà
    // la cwd del progetto, e Reasonance ascolta su loopback con i suoi server (lo strumento dell'anteprima per le AI,
    // `mcp_server.rs`, il server dell'anteprima, il proxy): la ricerca la scambiava per il sito, e l'anteprima mostrava
    // «usa POST /mcp». I server di Reasonance stanno tutti nel suo processo; i figli no (il server che l'agente accende
    // nasce sotto la CLI, che nasce sotto Reasonance: è proprio quello da trovare).
    let candidates = senza_reasonance(listening_loopback(), std::process::id());
    if candidates.is_empty() {
        return None;
    }

    // ⚠️ Aggiorniamo SOLO i PID in ascolto, non tutti i processi: su Windows leggere la cwd
    // significa leggere la memoria del processo, e vogliamo toccarne il meno possibile.
    let pids: Vec<Pid> = candidates
        .iter()
        .map(|(pid, _, _)| Pid::from_u32(*pid))
        .collect();
    // sysinfo 0.40: `System::new()` è fallibile (piattaforma non supportata): niente dev-server.
    let mut sys = System::new().ok()?;
    sys.refresh_processes_specifics(
        ProcessesToUpdate::Some(&pids),
        true,
        ProcessRefreshKind::nothing().with_cwd(UpdateKind::Always),
    );

    let mut best: Option<DevServer> = None;
    for (pid, port, host) in candidates {
        let Some(proc) = sys.process(Pid::from_u32(pid)) else {
            continue;
        };
        // cwd assente = non leggibile (permessi/antivirus/processo di sistema) → si degrada.
        let Some(cwd) = proc.cwd() else { continue };
        // Prima il confronto diretto, che è ciò che facevamo da sempre e non tocca il disco: su
        // Linux la cwd arriva già risolta dal kernel e questo basta.
        //
        // ⚠️ La normalizzazione è solo il RIPIEGO, e non deve poter scartare nulla: `canonicalize`
        // è una syscall che può fallire per motivi che non c'entrano col progetto (un mount di rete
        // irraggiungibile per un istante, i permessi di un processo altrui, una corsa mentre la
        // cartella viene rinominata). Se scartasse, l'utente vedrebbe «Avvia» per un dev-server già
        // acceso — cioè lo stesso sintomo di #274, rimesso in piedi dal suo stesso fix.
        if !stessa_cartella(cwd, &root, |p| dunce::canonicalize(p).ok()) {
            continue;
        }
        let found = DevServer {
            pid,
            port,
            url: format!("http://{host}:{port}"),
        };
        // Se lo stesso progetto espone più porte (es. vite + il suo HMR su un'altra), teniamo la
        // più bassa: è deterministico e in pratica è quella del sito.
        best = match best {
            Some(b) if b.port <= found.port => Some(b),
            _ => Some(found),
        };
    }
    best
}

/// Gestore di pacchetti dedotto dal **lockfile** (il segnale più affidabile), con il campo
/// `packageManager` del `package.json` (standard Corepack) che ha la precedenza se c'è.
fn detect_manager(dir: &Path, pkg: &serde_json::Value) -> String {
    // Corepack: `"packageManager": "pnpm@9.1.4"` → è una dichiarazione esplicita, vince.
    if let Some(pm) = pkg.get("packageManager").and_then(|v| v.as_str())
        && let Some(name) = pm.split('@').next()
        && !name.is_empty()
    {
        return name.to_string();
    }
    for (file, manager) in [
        ("pnpm-lock.yaml", "pnpm"),
        ("yarn.lock", "yarn"),
        ("bun.lockb", "bun"),
        ("bun.lock", "bun"),
        ("package-lock.json", "npm"),
    ] {
        if dir.join(file).is_file() {
            return manager.to_string();
        }
    }
    "npm".to_string() // nessun lockfile → il default ragionevole
}

/// Come si avvia questo progetto? `None` se non sembra un progetto Node avviabile.
///
/// Sullo **script** non esiste uno standard (`dev` in vite/next, `start` altrove, `serve` in
/// altri): proviamo l'ordine più comune — ma il risultato lo **mostriamo all'utente**, che può
/// correggerlo. Meglio un suggerimento sbagliato ma visibile che una magia che fallisce in silenzio.
pub fn suggest_command(project_dir: &Path) -> Option<SuggestedCommand> {
    let raw = std::fs::read_to_string(project_dir.join("package.json")).ok()?;
    let pkg: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let scripts = pkg.get("scripts")?.as_object()?;

    let script = ["dev", "start", "serve"]
        .into_iter()
        .find(|s| scripts.contains_key(*s))?
        .to_string();

    let manager = detect_manager(project_dir, &pkg);
    // `npm` esige `run` (tranne per `start`); pnpm/yarn/bun accettano la forma breve.
    let command_line = if manager == "npm" && script != "start" {
        format!("npm run {script}")
    } else {
        format!("{manager} {script}")
    };
    Some(SuggestedCommand {
        manager,
        script,
        command_line,
    })
}

/// Cartella del progetto della chat, validata (esiste ed è una cartella).
pub fn valid_dir(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    if !p.is_dir() {
        return Err(parola!("rust_devserver_cartella_non_esiste"));
    }
    Ok(p)
}

/// Pesca la **porta** da una riga di output del dev-server (`http://localhost:5173/`, ecc.).
///
/// Leggiamo la porta e **basta**: l'host che il dev-server stampa non dice su quale famiglia di
/// indirizzi si è davvero legato (Vite scrive `localhost` anche quando Node, da v17 in poi, lo
/// risolve in `::1` e ascolta in solo-IPv6). L'host giusto lo ricava `url_for_port` dalla tabella
/// dei socket, che è l'unica fonte che non mente.
///
/// **Non assumiamo la porta**: vite, se la 5173 è occupata, passa alla successiva da solo — quindi
/// la porta la si legge, non la si decide. (Gemello Rust di `preview/detectServer.ts`.)
pub fn port_in_line(line: &str) -> Option<u16> {
    for host in ["localhost", "127.0.0.1", "0.0.0.0", "[::1]", "[::]"] {
        for scheme in ["http://", "https://"] {
            let needle = format!("{scheme}{host}:");
            let Some(i) = line.find(&needle) else { continue };
            let rest = &line[i + needle.len()..];
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if digits.len() >= 2 {
                return digits.parse().ok();
            }
        }
    }
    None
}

/// L'URL con cui si raggiunge davvero quella porta, **letto dalla tabella dei socket**.
/// Se non la troviamo (gara di tempi, permessi), ripieghiamo su IPv4 — il caso di gran lunga più
/// comune — invece di piantarci.
fn url_for_port(port: u16) -> String {
    let host = listening_loopback()
        .into_iter()
        .find(|(_, p, _)| *p == port)
        .map(|(_, _, h)| h)
        .unwrap_or("127.0.0.1");
    format!("http://{host}:{port}")
}

/// Avvia il dev-server **come processo NOSTRO**, nella cartella del progetto, e ne ricava l'URL
/// leggendone l'output. Ritorna `(child, url)`.
///
/// Pulizia: mettiamo il figlio in un **process group** suo (Unix) / **gruppo nuovo** (Windows), così
/// `stop()` può abbattere l'intero albero — uccidere `npm` non basta: sopravvive `node`.
/// Se Reasonance crasha e resta un orfano, non è un dramma: `find_for_project` lo **ritrova** al
/// riavvio (per cwd) e l'utente può riusarlo o fermarlo.
pub async fn start(
    project_dir: &Path,
    command_line: &str,
) -> Result<(tokio::process::Child, DevServer), String> {
    use tokio::io::{AsyncBufReadExt, BufReader};

    let mut parts = command_line.split_whitespace();
    let program = parts.next().ok_or_else(|| parola!("rust_devserver_comando_vuoto"))?;
    let args: Vec<String> = parts.map(str::to_string).collect();

    // Windows: `pnpm`/`npm` sono shim `.cmd` → il nome nudo non basta (niente PATHEXT).
    let resolved = crate::claude::resolve_program(program).await;

    // Gruppo di processi dedicato: così `stop()` abbatte tutto l'albero, non solo `npm`. Su
    // Windows è `CREATE_NEW_PROCESS_GROUP`, che va **sommato** a `CREATE_NO_WINDOW` e non messo al
    // suo posto: ci pensa `processi::flag` (era proprio qui che #270 sopravviveva).
    let mut cmd = crate::processi::comando_tokio_con(&resolved, crate::processi::NUOVO_GRUPPO);
    cmd.args(&args)
        .current_dir(project_dir)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    {
        cmd.process_group(0);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| parola!("rust_devserver_non_parte", comando = command_line, e = e))?;
    let pid = child.id().ok_or_else(|| parola!("rust_devserver_processo_non_partito"))?;

    let stdout = child.stdout.take().ok_or("nessuno stdout")?;
    let stderr = child.stderr.take().ok_or("nessuno stderr")?;
    let (tx, rx) = tokio::sync::oneshot::channel::<u16>();
    let logs = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));

    // Un solo task legge entrambi i flussi: appena vede un URL lo comunica, poi continua a
    // svuotare le pipe (se si riempiono, il dev-server si blocca) e tiene le ultime righe: se
    // qualcosa va storto sono ciò che serve all'utente per capire perché.
    {
        let logs = logs.clone();
        tokio::spawn(async move {
            let mut tx = Some(tx);
            let mut out = BufReader::new(stdout).lines();
            let mut err = BufReader::new(stderr).lines();
            loop {
                let line = tokio::select! {
                    Ok(Some(l)) = out.next_line() => l,
                    Ok(Some(l)) = err.next_line() => l,
                    else => break,
                };
                if let Some(port) = port_in_line(&line)
                    && let Some(t) = tx.take()
                {
                    let _ = t.send(port);
                }
                if let Ok(mut g) = logs.lock() {
                    if g.len() >= 40 {
                        g.remove(0);
                    }
                    g.push(line);
                }
            }
        });
    }

    // 60s: `npm install` implicito e primo avvio di vite/next non sono istantanei.
    match tokio::time::timeout(std::time::Duration::from_secs(60), rx).await {
        Ok(Ok(port)) => {
            let url = url_for_port(port);
            Ok((child, DevServer { pid, port, url }))
        }
        _ => {
            let tail = logs
                .lock()
                .map(|g| g.join("\n"))
                .unwrap_or_default();
            // tutto il gruppo, come `stop`: uccidere solo `npm` lasciava vivo il server vero, che magari stava solo zitto
            stop(&mut child, pid).await;
            Err(if tail.trim().is_empty() {
                parola!("rust_devserver_senza_indirizzo", comando = command_line)
            } else {
                parola!("rust_devserver_non_partito", comando = command_line, coda = tail)
            })
        }
    }
}

/// Ferma un dev-server **avviato da noi**, con tutto il suo albero.
/// (Uccidere solo `npm` lascerebbe vivo `node`: è il classico orfano.)
pub async fn stop(child: &mut tokio::process::Child, pid: u32) {
    #[cfg(unix)]
    unsafe {
        // Segnale all'INTERO gruppo (il `-` davanti al pid): abbatte npm e i suoi figli.
        libc::kill(-(pid as i32), libc::SIGTERM);
    }
    #[cfg(windows)]
    {
        let _ = crate::processi::comando_tokio("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .output()
            .await;
    }
    let _ = child.kill().await;
}

/// All'uscita dell'app (`RunEvent::Exit`): il dev-server avviato da noi si spegne con il suo albero. Il pannello lo promette
/// («lo spengo quando chiudi»), ma l'uscita di Tauri non fa scattare il `kill_on_drop` e il server, capo del suo gruppo, restava
/// acceso (trovato dalla giornata tipo con un progetto npm, #426, 18/12/2026).
pub fn spegni_all_uscita(state: &DevServerState) {
    let preso = state.0.try_lock().ok().and_then(|mut g| g.take());
    if let Some((mut child, pid)) = preso {
        tauri::async_runtime::block_on(stop(&mut child, pid));
    }
}

// ── comandi Tauri ──────────────────────────────────────────────────────────────────────────────

/// Il dev-server avviato DA NOI (al più uno: l'anteprima è una). Quelli avviati dall'agente o
/// dall'utente non li teniamo qui — non sono nostri, e non li uccidiamo.
#[derive(Default)]
pub struct DevServerState(pub tokio::sync::Mutex<Option<(tokio::process::Child, u32)>>);

/// C'è già un dev-server acceso per questa cartella? (chiunque l'abbia avviato)
/// Se sì, l'anteprima ci si attacca **subito, gratis**: niente token, niente processi nuovi.
#[tauri::command]
pub fn dev_server_find(webview: tauri::Webview, project_dir: String) -> Result<Option<DevServer>, String> {
    crate::webview_guard::ensure_main(&webview)?;
    Ok(find_for_project(&valid_dir(&project_dir)?))
}

/// Come si avvia questo progetto? (mostrato all'utente e modificabile: niente magie)
#[tauri::command]
pub fn dev_server_suggest(
    webview: tauri::Webview,
    project_dir: String,
) -> Result<Option<SuggestedCommand>, String> {
    crate::webview_guard::ensure_main(&webview)?;
    Ok(suggest_command(&valid_dir(&project_dir)?))
}

/// Avvia il dev-server come processo NOSTRO. Sostituisce l'eventuale precedente (fermandolo).
#[tauri::command]
pub async fn dev_server_start(
    webview: tauri::Webview,
    state: tauri::State<'_, DevServerState>,
    project_dir: String,
    command: String,
) -> Result<DevServer, String> {
    crate::webview_guard::ensure_main(&webview)?;
    let dir = valid_dir(&project_dir)?;
    let (child, info) = start(&dir, command.trim()).await?;
    let mut guard = state.0.lock().await;
    if let Some((mut old, pid)) = guard.take() {
        stop(&mut old, pid).await;
    }
    *guard = Some((child, info.pid));
    Ok(info)
}

/// Ferma il dev-server che abbiamo avviato NOI (con tutto il suo albero).
#[tauri::command]
pub async fn dev_server_stop(
    webview: tauri::Webview,
    state: tauri::State<'_, DevServerState>,
) -> Result<(), String> {
    crate::webview_guard::ensure_main(&webview)?;
    let mut guard = state.0.lock().await;
    if let Some((mut child, pid)) = guard.take() {
        stop(&mut child, pid).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    static SEQ: AtomicU32 = AtomicU32::new(0);

    fn temp_proj(files: &[(&str, &str)]) -> PathBuf {
        let n = SEQ.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("reasonance_dev_{}_{}", std::process::id(), n));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for (rel, body) in files {
            let full = dir.join(rel);
            std::fs::create_dir_all(full.parent().unwrap()).unwrap();
            std::fs::write(full, body).unwrap();
        }
        dir.canonicalize().unwrap()
    }

    const PKG_VITE: &str = r#"{"scripts":{"dev":"vite","build":"vite build"}}"#;

    #[test]
    fn suggerisce_pnpm_dal_lockfile() {
        let d = temp_proj(&[("package.json", PKG_VITE), ("pnpm-lock.yaml", "")]);
        let s = suggest_command(&d).unwrap();
        assert_eq!(s.manager, "pnpm");
        assert_eq!(s.script, "dev");
        assert_eq!(s.command_line, "pnpm dev");
    }

    #[test]
    fn npm_richiede_run_per_gli_script_non_start() {
        let d = temp_proj(&[("package.json", PKG_VITE), ("package-lock.json", "{}")]);
        assert_eq!(suggest_command(&d).unwrap().command_line, "npm run dev");

        // `start` invece è un comando nativo di npm.
        let d2 = temp_proj(&[
            ("package.json", r#"{"scripts":{"start":"node server.js"}}"#),
            ("package-lock.json", "{}"),
        ]);
        assert_eq!(suggest_command(&d2).unwrap().command_line, "npm start");
    }

    #[test]
    fn il_campo_packageManager_di_corepack_ha_la_precedenza_sul_lockfile() {
        // Dichiarazione esplicita dell'utente: vince sul segnale indiretto del lockfile.
        let d = temp_proj(&[
            (
                "package.json",
                r#"{"packageManager":"yarn@4.1.0","scripts":{"dev":"vite"}}"#,
            ),
            ("package-lock.json", "{}"),
        ]);
        let s = suggest_command(&d).unwrap();
        assert_eq!(s.manager, "yarn");
        assert_eq!(s.command_line, "yarn dev");
    }

    #[test]
    fn ordine_degli_script_dev_start_serve() {
        let d = temp_proj(&[(
            "package.json",
            r#"{"scripts":{"serve":"x","start":"y","dev":"z"}}"#,
        )]);
        assert_eq!(suggest_command(&d).unwrap().script, "dev");

        let d2 = temp_proj(&[("package.json", r#"{"scripts":{"serve":"x","start":"y"}}"#)]);
        assert_eq!(suggest_command(&d2).unwrap().script, "start");
    }

    #[test]
    fn non_e_un_progetto_avviabile() {
        // Sito statico: nessun package.json → niente pulsante «Avvia».
        let d = temp_proj(&[("index.html", "<h1>ciao</h1>")]);
        assert!(suggest_command(&d).is_none());

        // package.json senza script utili.
        let d2 = temp_proj(&[("package.json", r#"{"scripts":{"test":"vitest"}}"#)]);
        assert!(suggest_command(&d2).is_none());
    }

    /// Un finto dev-server: un processo che apre una porta e resta lì, **con la cwd del progetto**.
    /// (Ci serve un processo VERO: la cwd si legge dal sistema operativo, non si può simulare.)
    fn spawn_fake_server(dir: &Path) -> Option<std::process::Child> {
        std::process::Command::new("python3")
            .arg("-c")
            .arg("import socket,time;s=socket.socket();s.bind(('127.0.0.1',0));s.listen();time.sleep(30)")
            .current_dir(dir)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .ok()
    }

    /// Il cuore: due progetti, due server → ognuno riconosce IL SUO, per working directory.
    /// Se si confondesse, l'anteprima di una chat mostrerebbe il progetto di un'altra: è
    /// esattamente il bug che questa funzione deve rendere impossibile.
    #[test]
    fn riconosce_il_server_del_proprio_progetto_e_non_quello_di_un_altro() {
        let a = temp_proj(&[("index.html", "A")]);
        let b = temp_proj(&[("index.html", "B")]);

        let (Some(mut ca), Some(mut cb)) = (spawn_fake_server(&a), spawn_fake_server(&b)) else {
            eprintln!("python3 assente → salto");
            return;
        };
        std::thread::sleep(std::time::Duration::from_millis(800));

        let fa = find_for_project(&a);
        let fb = find_for_project(&b);
        let _ = ca.kill();
        let _ = cb.kill();

        let fa = fa.expect("nessun server trovato per il progetto A");
        let fb = fb.expect("nessun server trovato per il progetto B");
        assert_eq!(fa.pid, ca.id(), "ha associato il processo sbagliato ad A");
        assert_eq!(fb.pid, cb.id(), "ha associato il processo sbagliato a B");
        assert_ne!(fa.port, fb.port, "stessa porta per due progetti diversi");

        let _ = std::fs::remove_dir_all(&a);
        let _ = std::fs::remove_dir_all(&b);
    }

    /// #425: aperta dal terminale dentro il progetto, Reasonance ha la cwd del progetto e ascolta su loopback (lo strumento
    /// dell'anteprima, il server dell'anteprima). La ricerca non deve mai dare Reasonance stessa come sito del progetto.
    /// Qui «Reasonance» è il processo della prova: ascolta su loopback, e la sua cwd è la cartella che si cerca.
    #[test]
    fn non_trova_mai_reasonance_stessa_anche_con_la_cwd_del_progetto() {
        let nostra = std::net::TcpListener::bind("127.0.0.1:0").expect("una porta per la prova");
        let porta = nostra.local_addr().unwrap().port();
        let cwd = std::env::current_dir().unwrap();
        let trovato = find_for_project(&cwd);
        assert!(
            trovato
                .as_ref()
                .is_none_or(|s| s.pid != std::process::id() && s.port != porta),
            "la ricerca ha preso il processo stesso come sito del progetto: {trovato:?}"
        );
        drop(nostra);
    }

    #[test]
    fn senza_reasonance_toglie_solo_le_porte_del_processo_dato() {
        let porte = vec![
            (10, 8000, "127.0.0.1"),
            (42, 38169, "127.0.0.1"),
            (11, 5173, "[::1]"),
            (42, 39629, "127.0.0.1"),
        ];
        assert_eq!(
            senza_reasonance(porte, 42),
            vec![(10, 8000, "127.0.0.1"), (11, 5173, "[::1]")]
        );
    }

    /// #274: il chiamante non deve pre-canonicalizzare. Chi ci passa la cartella la prende dalla
    /// chat o da un dialogo nativo, non da `canonicalize` — deve funzionare comunque.
    #[test]
    fn trova_il_server_anche_se_la_cartella_arriva_in_forma_non_canonica() {
        let d = temp_proj(&[("index.html", "X"), ("sotto/segnaposto", "")]);
        // `<progetto>/sotto/..` è la stessa cartella scritta in modo diverso.
        let storto = d.join("sotto").join("..");
        assert_ne!(storto, d, "il path di prova deve essere davvero non canonico");

        let Some(mut c) = spawn_fake_server(&d) else {
            eprintln!("python3 assente → salto");
            return;
        };
        std::thread::sleep(std::time::Duration::from_millis(800));
        let trovato = find_for_project(&storto);
        let _ = c.kill();

        assert_eq!(
            trovato.expect("nessun server trovato per la cartella scritta storta").pid,
            c.id()
        );
        let _ = std::fs::remove_dir_all(&d);
    }

    /// #274 in purezza — gira **solo su Windows**, cioè l'unico posto dove il bug esiste.
    ///
    /// Il bug era il confronto tra due modi di scrivere la stessa cartella: `std::fs::canonicalize`
    /// dà la forma verbatim (`\\?\C:\…`), la cwd che `sysinfo` legge dal PEB è grezza (`C:\…`).
    /// Questo test fallisce se qualcuno rimette `std::fs::canonicalize` in `find_for_project`.
    ///
    /// ⚠️ Su Linux non è riproducibile: `canonicalize` non aggiunge prefissi e i due lati coincidono
    /// già. È esattamente il motivo per cui il bug è arrivato fino all'utente.
    #[cfg(windows)]
    #[test]
    fn su_windows_la_cartella_normalizzata_ha_la_stessa_forma_della_cwd_di_sysinfo() {
        let d = temp_proj(&[("index.html", "X")]);
        let verbatim = std::fs::canonicalize(&d).unwrap();
        let nostra = dunce::canonicalize(&d).unwrap();

        assert!(
            verbatim.to_string_lossy().starts_with(r"\\?\"),
            "std::fs::canonicalize non è più verbatim: la premessa di #274 è cambiata"
        );
        assert!(
            !nostra.to_string_lossy().starts_with(r"\\?\"),
            "dunce ha restituito la forma verbatim: il confronto con la cwd di sysinfo tornerebbe \
             a fallire sempre (#274)"
        );
        let _ = std::fs::remove_dir_all(&d);
    }

    // ── #274 con percorsi scritti alla maniera di Windows, provati su qualunque sistema ───────────────────────
    // Un processo con una cwd di Windows su Linux non esiste, ma il confronto sì: sono Path scritti in un modo o in un
    // altro. `windows` finge ciò che il disco di Windows risponde a `dunce::canonicalize` per ogni modo di scrivere la
    // cartella `C:\Users\Marta\Sito`: la forma verbatim di `std::fs::canonicalize`, le maiuscole che cambiano, il
    // nome corto. Un modo che non conosce è una cartella che non esiste (`None`).

    const VERA: &str = r"C:\Users\Marta\Sito";

    fn windows(p: &Path) -> Option<PathBuf> {
        match p.to_str()? {
            r"\\?\C:\Users\Marta\Sito" | r"c:\users\marta\sito" | r"C:\Users\MARTA~1\Sito" | VERA => {
                Some(PathBuf::from(VERA))
            }
            r"C:\Users\Marta\Altro" => Some(PathBuf::from(r"C:\Users\Marta\Altro")),
            _ => None,
        }
    }

    #[test]
    fn la_cwd_in_forma_verbatim_e_la_cartella_del_progetto() {
        // il caso di #274: `std::fs::canonicalize` dà `\\?\C:\…`, sysinfo la cwd grezza `C:\…`. Qui al contrario (la
        // cwd arriva verbatim, il progetto è semplice) e sono due Path diversi: il confronto diretto, da solo, dice no.
        let root = Path::new(VERA);
        let cwd = Path::new(r"\\?\C:\Users\Marta\Sito");
        assert_ne!(cwd, root, "la premessa: due modi di scrivere la stessa cartella non sono uguali");
        assert!(stessa_cartella(cwd, root, windows), "la cartella è la stessa: Reasonance deve riconoscere il server");
    }

    #[test]
    fn maiuscole_e_nome_corto_sono_la_stessa_cartella() {
        let root = Path::new(VERA);
        for cwd in [r"c:\users\marta\sito", r"C:\Users\MARTA~1\Sito"] {
            assert!(stessa_cartella(Path::new(cwd), root, windows), "{cwd}");
        }
    }

    #[test]
    fn il_confronto_diretto_non_tocca_il_disco() {
        // la cwd già uguale (su Linux è sempre così): `risolvi` non si chiama, e non può cambiare la risposta
        let root = Path::new(VERA);
        assert!(stessa_cartella(root, root, |_| panic!("ha toccato il disco")));
    }

    #[test]
    fn un_altro_progetto_non_si_scambia_per_questo() {
        let root = Path::new(VERA);
        for cwd in [r"C:\Users\Marta\Altro", r"C:\Users\Marta\Sito2", r"C:\Users\Marta", r"D:\Users\Marta\Sito"] {
            assert!(!stessa_cartella(Path::new(cwd), root, windows), "{cwd}");
        }
    }

    #[test]
    fn se_la_normalizzazione_non_riesce_vale_il_confronto_diretto() {
        // `canonicalize` può fallire per motivi che non c'entrano col progetto (un mount che non risponde, i permessi di
        // un processo altrui): il ripiego non deve scartare ciò che il confronto diretto riconosce, né inventare il resto
        let root = Path::new(VERA);
        assert!(stessa_cartella(root, root, |_| None));
        assert!(!stessa_cartella(Path::new(r"\\?\C:\Users\Marta\Sito"), root, |_| None));
    }

    #[test]
    fn pesca_la_porta_dall_output_del_dev_server() {
        // Righe reali stampate da vite/next/astro.
        assert_eq!(port_in_line("  ➜  Local:   http://localhost:5173/"), Some(5173));
        assert_eq!(port_in_line("- Local:        http://127.0.0.1:3000"), Some(3000));
        assert_eq!(port_in_line("Serving on http://0.0.0.0:4321/"), Some(4321));
        assert_eq!(port_in_line("Listening on http://[::1]:8080"), Some(8080));
        // Rumore: nessun falso positivo.
        assert_eq!(port_in_line("vite v7.0.0 ready in 120 ms"), None);
        assert_eq!(port_in_line("visita https://vitejs.dev"), None);
    }

    /// ⚠️ REGRESSIONE del collaudo 0.0.33: l'URL conteneva `localhost`, che risolve **sia** in
    /// `127.0.0.1` **sia** in `::1`. Col dev-server legato alla sola IPv4, il proxy finiva su `::1`
    /// e falliva («error sending request…») **mentre il chip diceva che era acceso** — perché noi
    /// l'avevamo visto, giustamente, nella tabella dei socket. Mai più `localhost` in questi URL.
    #[test]
    fn l_url_del_dev_server_non_usa_mai_localhost_ambiguo() {
        assert_eq!(host_for("127.0.0.1"), "127.0.0.1");
        assert_eq!(host_for("0.0.0.0"), "127.0.0.1");
        assert_eq!(host_for("::1"), "[::1]");
        assert_eq!(host_for("::"), "[::1]");

        // E l'URL che consegniamo al proxy non deve MAI contenere `localhost`.
        let d = temp_proj(&[("index.html", "A")]);
        let Some(mut c) = spawn_fake_server(&d) else {
            eprintln!("python3 assente → salto");
            return;
        };
        std::thread::sleep(std::time::Duration::from_millis(800));
        let found = find_for_project(&d);
        let _ = c.kill();

        let found = found.expect("server non trovato");
        assert!(
            !found.url.contains("localhost"),
            "URL ambiguo verso il proxy: {}",
            found.url
        );
        assert_eq!(found.url, format!("http://127.0.0.1:{}", found.port));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// CICLO COMPLETO contro un **vite reale** (gated da env: serve un progetto già installato).
    /// `REASONANCE_TEST_VITE_PROJECT=/percorso/al/progetto cargo test -p reasonance dev_server -- --nocapture`
    #[tokio::test]
    async fn collaudo_dal_vivo_avvia_ritrova_e_ferma_vite() {
        let Ok(dir) = std::env::var("REASONANCE_TEST_VITE_PROJECT") else {
            eprintln!("REASONANCE_TEST_VITE_PROJECT non impostata → salto");
            return;
        };
        let dir = PathBuf::from(dir).canonicalize().unwrap();

        // 1) Il comando lo DEDUCIAMO (e nell'app lo mostriamo all'utente).
        let sug = suggest_command(&dir).expect("non riconosciuto come progetto avviabile");
        eprintln!("✓ comando dedotto: {}", sug.command_line);

        // 2) Lo avviamo NOI e ne leggiamo l'URL dall'output (senza assumere la porta).
        let (mut child, info) = start(&dir, &sug.command_line).await.expect("avvio fallito");
        eprintln!("✓ avviato: pid {} → {}", info.pid, info.url);

        // 3) Lo ritroviamo per CWD — è il meccanismo che, alla ripresa di una chat, ci fa
        //    riagganciare senza spendere un token.
        let found = find_for_project(&dir).expect("avviato ma NON ritrovato per cwd");
        eprintln!("✓ ritrovato per cwd: pid {} porta {}", found.pid, found.port);
        assert_eq!(found.port, info.port, "porta diversa da quella annunciata");

        // 4) Lo fermiamo con tutto l'albero (uccidere solo `npm` lascerebbe vivo `node`).
        stop(&mut child, info.pid).await;
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        assert!(
            find_for_project(&dir).is_none(),
            "il dev-server è ancora vivo dopo lo stop: albero non abbattuto (orfano)"
        );
        eprintln!("✓ fermato, nessun orfano");
    }

    #[test]
    fn nessun_server_per_una_cartella_qualunque() {
        let d = temp_proj(&[("index.html", "x")]);
        assert!(find_for_project(&d).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }
}
