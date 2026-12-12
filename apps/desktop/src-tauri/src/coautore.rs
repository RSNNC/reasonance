//! Reasonance coautore dei commit (deciso dal proprietario il 10/12/2026: acceso di serie, si spegne dalle
//! Impostazioni). I commit che le AI lanciate da Reasonance fanno, con qualunque CLI, finiscono con
//! `Co-authored-by: Reasonance <…>`: l'indirizzo è quello privato dell'account GitHub `REASONANCE-BUILD`, creato apposta,
//! così GitHub mostra Reasonance fra gli autori del commit.
//!
//! Come, senza toccare un file della persona: a ogni lancio la CLI riceve, nell'ambiente, una configurazione di git
//! (`GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n`, git ≥ 2.31) che vale solo per i processi di quella sessione:
//! `core.hooksPath` va alla cartella degli hook di Reasonance (`<dati dell'app>/coautore/hooks/`). Lì c'è uno stesso
//! script per ogni nome di hook di git: passa la mano all'hook del progetto, se c'è (la cartella che il progetto userebbe
//! senza di noi, anche la sua `core.hooksPath`: husky e simili continuano a funzionare), e in `prepare-commit-msg`, dopo
//! quello del progetto, aggiunge la riga con `git interpret-trailers` (`addIfDifferent`: mai due volte). Non la aggiunge ai
//! commit di merge e di squash, né a quelli scritti nell'editor (un messaggio vuoto, che git annullerebbe, non diventa
//! un commit con la sola riga).
//!
//! Spento: l'ambiente non cambia, e git fa come sempre.

use std::path::{Path, PathBuf};

/// L'account GitHub `REASONANCE-BUILD` (id 270735277), col suo indirizzo privato: è quello che GitHub riconosce.
pub const RIGA: &str =
    "Co-authored-by: Reasonance <270735277+REASONANCE-BUILD@users.noreply.github.com>";

/// Tutti gli hook che git può chiamare (githooks(5)): ognuno deve passare la mano a quello del progetto, perché
/// `core.hooksPath` li prende tutti, non solo quello dei commit.
const HOOK: &[&str] = &[
    "applypatch-msg",
    "pre-applypatch",
    "post-applypatch",
    "pre-commit",
    "pre-merge-commit",
    "prepare-commit-msg",
    "commit-msg",
    "post-commit",
    "pre-rebase",
    "post-checkout",
    "post-merge",
    "pre-push",
    "pre-receive",
    "update",
    "proc-receive",
    "post-receive",
    "post-update",
    "reference-transaction",
    "push-to-checkout",
    "pre-auto-gc",
    "post-rewrite",
    "sendemail-validate",
    "fsmonitor-watchman",
    "p4-changelist",
    "p4-prepare-changelist",
    "p4-post-changelist",
    "p4-pre-submit",
    "post-index-change",
];

/// Lo script, uguale per ogni nome. `REASONANCE_GIT_CONFIG_PRIMA` è quante voci di configurazione c'erano
/// nell'ambiente prima delle nostre: rileggendo con quel numero, git dice la cartella degli hook del progetto.
const SCRIPT: &str = r#"#!/bin/sh
# Reasonance: aggiunge «Co-authored-by: Reasonance» ai commit delle AI e passa la mano agli hook del progetto.
# Lo scrive l'app a ogni lancio di una AI: non si modifica a mano. Si spegne dalle Impostazioni di Reasonance.
nome=$(basename "$0")
dir=$(GIT_CONFIG_COUNT="${REASONANCE_GIT_CONFIG_PRIMA:-0}" git rev-parse --git-path hooks 2>/dev/null)
suo=""
if [ -n "$dir" ] && [ -f "$dir/$nome" ] && [ -x "$dir/$nome" ]; then
	case "$(cd "$dir" 2>/dev/null && pwd -P)" in
		"$(cd "$(dirname "$0")" && pwd -P)") ;;
		*) suo="$dir/$nome" ;;
	esac
fi
if [ "$nome" != "prepare-commit-msg" ]; then
	if [ -n "$suo" ]; then exec "$suo" "$@"; fi
	exit 0
fi
if [ -n "$suo" ]; then "$suo" "$@" || exit $?; fi
if [ -n "$REASONANCE_COAUTORE" ]; then
	case "$2" in
		message|template|commit)
			git interpret-trailers --in-place --if-exists addIfDifferent --trailer "$REASONANCE_COAUTORE" "$1" || true ;;
	esac
fi
exit 0
"#;

/// La cartella degli hook di Reasonance: `<dati dell'app>/coautore/hooks`.
pub fn cartella(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("coautore")
        .join("hooks"))
}

/// Scrive gli script, se mancano o sono diversi (un'app aggiornata può cambiarli).
pub fn prepara(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    for nome in HOOK {
        let file = dir.join(nome);
        if std::fs::read_to_string(&file).ok().as_deref() != Some(SCRIPT) {
            std::fs::write(&file, SCRIPT).map_err(|e| e.to_string())?;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Le variabili da dare alla CLI. `prima` = le voci `GIT_CONFIG_COUNT` che l'ambiente dell'app ha già (le nostre vanno
/// dopo, e quelle della persona restano). Un numero che non si legge vale come nessuna voce: git farebbe lo stesso.
pub fn ambiente(dir: &Path, prima: Option<&str>) -> Vec<(String, String)> {
    let n: usize = prima.and_then(|v| v.trim().parse().ok()).unwrap_or(0);
    vec![
        ("GIT_CONFIG_COUNT".into(), (n + 1).to_string()),
        (format!("GIT_CONFIG_KEY_{n}"), "core.hooksPath".into()),
        (
            format!("GIT_CONFIG_VALUE_{n}"),
            dir.to_string_lossy().replace('\\', "/"),
        ),
        ("REASONANCE_GIT_CONFIG_PRIMA".into(), n.to_string()),
        ("REASONANCE_COAUTORE".into(), RIGA.to_string()),
    ]
}

/// Per `agent_start`: niente se spento; se la cartella non si scrive, la CLI parte lo stesso senza la riga (un commit
/// senza coautore è meglio di una chat che non parte).
pub fn per_il_lancio(app: &tauri::AppHandle, acceso: bool) -> Vec<(String, String)> {
    if !acceso {
        return Vec::new();
    }
    match cartella(app).and_then(|d| prepara(&d).map(|_| d)) {
        Ok(d) => ambiente(&d, std::env::var("GIT_CONFIG_COUNT").ok().as_deref()),
        Err(e) => {
            eprintln!("[coautore] gli hook non si scrivono ({e}): la AI parte senza la riga");
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn git(dir: &Path, envs: &[(String, String)], args: &[&str]) -> std::process::Output {
        Command::new("git")
            .args(args)
            .current_dir(dir)
            .env_remove("GIT_CONFIG_COUNT")
            .env("GIT_AUTHOR_NAME", "Marta")
            .env("GIT_AUTHOR_EMAIL", "marta@casa.it")
            .env("GIT_COMMITTER_NAME", "Marta")
            .env("GIT_COMMITTER_EMAIL", "marta@casa.it")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .envs(envs.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .output()
            .expect("git c'è")
    }

    /// Una repo nuova in una cartella temporanea, e la cartella degli hook di Reasonance accanto.
    fn banco(nome: &str) -> (PathBuf, PathBuf) {
        let base =
            std::env::temp_dir().join(format!("reasonance-coautore-{nome}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let repo = base.join("progetto");
        std::fs::create_dir_all(&repo).unwrap();
        assert!(git(&repo, &[], &["init", "-q"]).status.success());
        let hooks = base.join("hooks");
        prepara(&hooks).unwrap();
        (repo, hooks)
    }

    fn ultimo_messaggio(repo: &Path) -> String {
        String::from_utf8(git(repo, &[], &["log", "-1", "--format=%B"]).stdout).unwrap()
    }

    fn commit(
        repo: &Path,
        envs: &[(String, String)],
        file: &str,
        msg: &str,
    ) -> std::process::Output {
        std::fs::write(repo.join(file), file).unwrap();
        git(repo, envs, &["add", file]);
        git(repo, envs, &["commit", "-q", "-m", msg])
    }

    #[test]
    fn acceso_il_commit_ha_reasonance_coautore_una_volta_sola() {
        let (repo, hooks) = banco("acceso");
        let env = ambiente(&hooks, None);
        assert!(commit(&repo, &env, "a.txt", "Prima pagina")
            .status
            .success());
        let msg = ultimo_messaggio(&repo);
        assert!(msg.starts_with("Prima pagina\n\n"), "{msg}");
        assert_eq!(msg.matches(RIGA).count(), 1, "{msg}");
        // l'amend non la raddoppia
        assert!(git(&repo, &env, &["commit", "-q", "--amend", "-m", &msg])
            .status
            .success());
        assert_eq!(ultimo_messaggio(&repo).matches(RIGA).count(), 1);
        // `--no-verify` salta pre-commit e commit-msg, non prepare-commit-msg (githooks(5)): la riga c'è lo stesso
        std::fs::write(repo.join("b.txt"), "b").unwrap();
        git(&repo, &env, &["add", "b.txt"]);
        assert!(git(
            &repo,
            &env,
            &["commit", "-q", "--no-verify", "-m", "Seconda"]
        )
        .status
        .success());
        assert_eq!(ultimo_messaggio(&repo).matches(RIGA).count(), 1);
    }

    #[test]
    fn spento_o_fuori_da_reasonance_il_commit_non_cambia() {
        let (repo, _hooks) = banco("spento");
        assert!(commit(&repo, &[], "a.txt", "Prima pagina").status.success());
        assert!(!ultimo_messaggio(&repo).contains("Reasonance"));
    }

    #[test]
    fn gli_hook_del_progetto_girano_ancora_e_possono_fermare_il_commit() {
        let (repo, hooks) = banco("progetto");
        let env = ambiente(&hooks, None);
        // un hook del progetto in .git/hooks: scrive un segno, e un pre-commit che rifiuta un file
        let suoi = repo.join(".git/hooks");
        std::fs::write(
            suoi.join("post-commit"),
            "#!/bin/sh\necho fatto >> .git/segno\n",
        )
        .unwrap();
        std::fs::write(
            suoi.join("pre-commit"),
            "#!/bin/sh\ngit diff --cached --name-only | grep -q vietato && exit 1\nexit 0\n",
        )
        .unwrap();
        #[cfg(unix)]
        for f in ["post-commit", "pre-commit"] {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(suoi.join(f), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert!(commit(&repo, &env, "a.txt", "Uno").status.success());
        assert_eq!(
            std::fs::read_to_string(repo.join(".git/segno")).unwrap(),
            "fatto\n"
        );
        assert!(
            !commit(&repo, &env, "vietato.txt", "Due").status.success(),
            "il pre-commit del progetto ferma ancora"
        );
    }

    #[test]
    fn rispetta_la_core_hookspath_del_progetto_e_le_voci_che_c_erano() {
        let (repo, hooks) = banco("husky");
        // il progetto ha i suoi hook altrove (come husky), con un commit-msg che aggiunge una riga sua
        std::fs::create_dir_all(repo.join(".husky")).unwrap();
        std::fs::write(
            repo.join(".husky/commit-msg"),
            "#!/bin/sh\necho 'Visto: husky' >> \"$1\"\n",
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(
                repo.join(".husky/commit-msg"),
                std::fs::Permissions::from_mode(0o755),
            )
            .unwrap();
        }
        git(&repo, &[], &["config", "core.hooksPath", ".husky"]);
        // una voce della persona già nell'ambiente: resta, la nostra va dopo
        let mut env = vec![
            ("GIT_CONFIG_KEY_0".to_string(), "user.name".to_string()),
            ("GIT_CONFIG_VALUE_0".to_string(), "Marta Rossi".to_string()),
        ];
        env.extend(ambiente(&hooks, Some("1")));
        assert!(commit(&repo, &env, "a.txt", "Uno").status.success());
        let msg = ultimo_messaggio(&repo);
        assert!(msg.contains("Visto: husky"), "{msg}");
        assert!(msg.contains(RIGA), "{msg}");
        let autore =
            String::from_utf8(git(&repo, &[], &["log", "-1", "--format=%cn"]).stdout).unwrap();
        assert!(autore.trim() == "Marta" || autore.trim() == "Marta Rossi");
    }

    #[test]
    fn merge_senza_riga() {
        let (repo, hooks) = banco("merge");
        let env = ambiente(&hooks, None);
        assert!(commit(&repo, &[], "a.txt", "Base").status.success());
        git(&repo, &[], &["checkout", "-q", "-b", "altro"]);
        assert!(commit(&repo, &[], "b.txt", "Altro").status.success());
        git(&repo, &[], &["checkout", "-q", "-"]);
        assert!(commit(&repo, &[], "c.txt", "Qui").status.success());
        assert!(git(&repo, &env, &["merge", "-q", "--no-edit", "altro"])
            .status
            .success());
        assert!(!ultimo_messaggio(&repo).contains(RIGA));
    }
}
