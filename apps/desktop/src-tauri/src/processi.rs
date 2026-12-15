//! Come nascono i processi figli — un posto solo.
//!
//! Su Windows l'exe di release è un'app GUI (subsystem `windows`, nessuna console): ogni processo
//! console che lanciamo — `where`, gli shim `.cmd` di npm, la CLI agentica a ogni turno, il
//! `cmd /C` dei tool — si apre la SUA finestra di terminale, e all'utente ne lampeggia una raffica
//! (#270: ~10 all'avvio dal rilevamento delle CLI, più una per turno con Antigravity/Codex/opencode).
//! In debug non si vede, perché la console del padre viene ereditata: si manifesta solo nella
//! release, cioè addosso all'utente.
//!
//! `CREATE_NO_WINDOW` la sopprime. Vale per **ogni** spawn, senza eccezioni note — perciò i
//! `Command` si costruiscono da qui e non con `Command::new` sparso per i moduli: erano 8 siti e
//! nessuno aveva il flag. Il test `nessun_command_new_fuori_da_questo_modulo` fa fallire la suite
//! se ne nasce un nono che dimentica di passare di qua.

use std::ffi::OsStr;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// `CREATE_NO_WINDOW`: il figlio non riceve una console. La ragione d'essere di questo modulo.
// Fuori da Windows la usano solo i test: la logica dei flag si verifica ovunque, applicarli no.
#[cfg_attr(not(windows), allow(dead_code))]
pub const NO_WINDOW: u32 = 0x0800_0000;

/// `CREATE_NEW_PROCESS_GROUP`: gruppo di processi dedicato, senza il quale `taskkill /T` non
/// abbatte l'albero del dev-server (`dev_server::stop`). Va messo **in OR** con [`NO_WINDOW`], mai
/// al suo posto: `creation_flags` sovrascrive il valore precedente invece di accumularlo, ed è
/// esattamente così che #270 è sopravvissuta nell'unico punto che i flag li impostava già.
pub const NUOVO_GRUPPO: u32 = 0x0000_0200;

/// I flag di creazione di un figlio, dati quelli extra chiesti dal chiamante.
///
/// È separata dalla costruzione del `Command` per una ragione precisa: né `std::process::Command`
/// né quello di tokio espongono un getter per i creation flags, quindi senza questa funzione pura
/// non ci sarebbe modo di testare che #270 non torni.
#[cfg_attr(not(windows), allow(dead_code))]
pub const fn flag(extra: u32) -> u32 {
    NO_WINDOW | extra
}

/// `tokio::process::Command` che su Windows non apre finestre.
pub fn comando_tokio(program: impl AsRef<OsStr>) -> tokio::process::Command {
    comando_tokio_con(program, 0)
}

/// Come [`comando_tokio`], con flag Windows aggiuntivi messi in OR (vedi [`flag`]).
pub fn comando_tokio_con(program: impl AsRef<OsStr>, extra: u32) -> tokio::process::Command {
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut cmd = tokio::process::Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(flag(extra));
    #[cfg(not(windows))]
    let _ = extra;
    cmd
}

/// `std::process::Command` che su Windows non apre finestre.
pub fn comando_std(program: impl AsRef<OsStr>) -> std::process::Command {
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(flag(0));
    cmd
}

/// Come [`comando_tokio`], per un figlio da abbattere **con tutto il suo albero**: nasce capo di
/// un gruppo di processi suo (Unix `process_group(0)`, Windows `CREATE_NEW_PROCESS_GROUP`), così
/// [`abbatti_albero`] raggiunge anche i nipoti — i comandi lanciati dall'agente, i server MCP, e su
/// Windows il processo vero dietro lo shim `cmd.exe` di npm (#308 P-01).
pub fn comando_tokio_albero(program: impl AsRef<OsStr>) -> tokio::process::Command {
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cmd = comando_tokio_con(program, NUOVO_GRUPPO);
    #[cfg(unix)]
    cmd.process_group(0);
    cmd
}

/// Abbatte un figlio nato da [`comando_tokio_albero`] con tutto il suo albero, senza bloccare chi
/// chiama (i comandi Tauri sincroni girano sul thread principale).
///
/// Uccidere solo il figlio lascia vivi i nipoti, che vengono adottati e restano col loro peso: su
/// Windows lo shim npm è `cmd.exe` → `claude.exe`/`node`, e `TerminateProcess` sul solo `cmd.exe`
/// non tocca il resto.
/// Come `abbatti_albero`, ma ASPETTA che l'albero sia abbattuto prima di tornare. Serve quando
/// subito dopo il processo esce di colpo (`std::process::exit` dell'installatore di Windows, #331):
/// lì un thread a parte verrebbe ucciso prima di aver lanciato `taskkill`, e le CLI resterebbero
/// orfane. Su Unix è già sincrono (`kill(2)` sul gruppo).
pub fn abbatti_albero_e_aspetta(child: tokio::process::Child) {
    #[cfg(unix)]
    abbatti_albero(child);
    #[cfg(windows)]
    {
        let mut child = child;
        if let Some(pid) = child.id() {
            let _ = comando_std("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .status();
        }
        let _ = child.start_kill();
    }
}

/// Abbatte l'albero di un processo e ASPETTA che il capo sia uscito davvero (al più `entro`). Serve a chi deve
/// riaprire subito ciò che il processo teneva: Codex non riprende una sessione che ha ancora uno scrittore vivo
/// («already has an active writer», #3).
pub async fn abbatti_albero_e_attendi(mut child: tokio::process::Child, entro: std::time::Duration) {
    let pid = child.id();
    #[cfg(unix)]
    if let Some(pid) = pid {
        // SAFETY: come in `abbatti_albero`; il figlio non è ancora stato raccolto, il pid non è riciclato.
        unsafe { libc::kill(-(pid as i32), libc::SIGKILL) };
    }
    #[cfg(windows)]
    if let Some(pid) = pid {
        let _ = tokio::task::spawn_blocking(move || {
            comando_std("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .status()
        })
        .await;
    }
    let _ = child.start_kill();
    let _ = tokio::time::timeout(entro, child.wait()).await;
}

pub fn abbatti_albero(mut child: tokio::process::Child) {
    let pid = child.id();
    #[cfg(unix)]
    {
        if let Some(pid) = pid {
            // SAFETY: kill(2) non tocca memoria. Il pid negativo indica il GRUPPO, il cui capo è il
            // figlio stesso (`process_group(0)`); il pid non può essere stato riciclato, perché
            // `child` non è ancora stato raccolto (lo raccoglie il suo drop, qui sotto).
            unsafe { libc::kill(-(pid as i32), libc::SIGKILL) };
        }
        let _ = child.start_kill();
    }
    #[cfg(windows)]
    {
        // `taskkill /T` ricostruisce l'albero dai padri: quando parte il figlio deve essere ancora
        // VIVO, quindi niente `start_kill` prima. Il suo esito si aspetta in un thread a parte.
        std::thread::spawn(move || {
            if let Some(pid) = pid {
                let _ = comando_std("taskkill")
                    .args(["/PID", &pid.to_string(), "/T", "/F"])
                    .status();
            }
            let _ = child.start_kill();
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ogni_figlio_nasce_senza_finestra() {
        assert_eq!(flag(0) & NO_WINDOW, NO_WINDOW);
    }

    /// La trappola di #270: `creation_flags` **sovrascrive**. `dev_server` impostava solo
    /// `CREATE_NEW_PROCESS_GROUP` e restava senza `NO_WINDOW`; se un domani qualcuno passasse i
    /// flag extra al posto dei nostri invece che in OR, tornerebbe la finestra — e `taskkill /T`
    /// si romperebbe nel caso simmetrico.
    #[test]
    fn i_flag_extra_si_sommano_e_non_cancellano_il_no_window() {
        let f = flag(NUOVO_GRUPPO);
        assert_eq!(f & NO_WINDOW, NO_WINDOW, "la finestra di console tornerebbe (#270)");
        assert_eq!(f & NUOVO_GRUPPO, NUOVO_GRUPPO, "taskkill /T non abbatterebbe l'albero");
    }

    /// Test d'architettura: nessuno spawn deve nascere fuori da qui, o si ricomincia da capo con i
    /// flag divergenti (era già successo: 8 siti, 1 solo con i flag, e quello sbagliato).
    ///
    /// Guarda solo il codice di produzione: dentro `#[cfg(test)]` i `Command::new` diretti sono
    /// legittimi (i test avviano `cat`, `sh`, `python3` per finta e non hanno un utente davanti).
    ///
    /// ⚠️ Copre **tutto** il crate, `crates/` compreso: la prima versione guardava solo `src/`, e uno
    /// spawn in una crate sorella le sarebbe passato accanto invisibile. E vieta gli **alias**
    /// (`use std::process::Command as Cmd`): con un alias la ricerca del nome non troverebbe niente e
    /// la finestra di console tornerebbe con la suite verde.
    #[test]
    fn nessun_command_new_fuori_da_questo_modulo() {
        let radice = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let src = radice.join("src");
        let mut colpevoli = Vec::new();
        let mut da_visitare = vec![src.clone(), radice.join("crates")];
        while let Some(dir) = da_visitare.pop() {
            // `crates/` può non esistere in un checkout parziale: si salta invece di esplodere.
            let Ok(voci) = std::fs::read_dir(&dir) else { continue };
            for voce in voci {
                let path = voce.expect("voce di directory").path();
                if path.is_dir() {
                    da_visitare.push(path);
                    continue;
                }
                if path.extension().and_then(OsStr::to_str) != Some("rs") {
                    continue;
                }
                if path.file_name().and_then(OsStr::to_str) == Some("processi.rs") {
                    continue;
                }
                let testo = std::fs::read_to_string(&path).expect("sorgente leggibile");
                // I test hanno diritto ai loro finti eseguibili: si guarda solo ciò che sta prima.
                let produzione = match testo.find("#[cfg(test)]") {
                    Some(i) => &testo[..i],
                    None => &testo[..],
                };
                for (n, riga) in produzione.lines().enumerate() {
                    // I commenti citano `Command::new(` per spiegare perché NON si usa (claude.rs
                    // parla degli shim `.cmd` di npm): sarebbe un falso positivo, e il primo giro
                    // di questo test l'ha preso davvero.
                    if riga.trim_start().starts_with("//") {
                        continue;
                    }
                    let nudo = riga.replace(' ', "");
                    // `nudo` toglie gli spazi: `Command :: new (` è lo stesso spawn scritto storto, e
                    // non c'è un `cargo fmt` nel giro che lo normalizzi prima che arrivi in main.
                    let spawn_diretto = nudo.contains("Command::new(");
                    // Un alias renderebbe il nome irriconoscibile (`use ... Command as Cmd` → `Cmd::new`):
                    // qui si vieta l'alias, che è l'unico modo di prenderlo con una ricerca testuale.
                    let alias = nudo.contains("process::Commandas");
                    if spawn_diretto || alias {
                        let file = path.strip_prefix(radice).unwrap_or(&path).display();
                        let perche = if alias { "alias di Command" } else { "spawn diretto" };
                        colpevoli.push(format!("{file}:{} ({perche})", n + 1));
                    }
                }
            }
        }
        assert!(
            colpevoli.is_empty(),
            "questi spawn non passano da `processi` e su Windows aprono una finestra di console \
             (#270) — usa `comando_tokio`/`comando_std`: {colpevoli:?}"
        );
    }
}
