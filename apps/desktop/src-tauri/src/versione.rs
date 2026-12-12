//! La versione minima di una CLI (#378). Ogni ricetta può dire `minVersion`, «la versione più vecchia con cui la
//! ricetta funziona»: opencode 1.17.12 (da lì esiste `--auto`, la modalità autonoma, e opencode rifiuta le opzioni
//! che non conosce), Codex 0.79.0 (da lì accetta `--dangerously-bypass-approvals-and-sandbox` dopo `exec resume`),
//! Antigravity 1.5.0 (il lancio e il login provati). Sotto, la CLI non si lancia: l'interfaccia lo dice a parole, e
//! `agent_start` lo ricontrolla da sé, così non dipende solo dall'interfaccia.
//!
//! Il confronto segue semver (il crate di Cargo): `1.1.50-beta` viene prima di `1.1.50`, quindi è troppo vecchia.
//! Una versione che non si legge non chiude fuori nessuno: senza saperlo, la CLI si lancia come prima.

use crate::parola;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

/// La versione in forma semver, anche dalle forme che scrivono le CLI: «v1.2.3», «1.2» (patch 0), «1.2.3.4» (le parti
/// oltre la terza non contano), «1.2.3+build» (la build non conta nel confronto).
fn semver_di(s: &str) -> Option<semver::Version> {
    let s = s.trim().trim_start_matches(['v', 'V']);
    let s = s.split('+').next()?;
    let (numeri, pre) = match s.split_once('-') {
        Some((n, p)) => (n, Some(p)),
        None => (s, None),
    };
    let mut parti = numeri.split('.');
    let mut numero = |obbligatorio: bool| -> Option<u64> {
        match parti.next() {
            Some(p) => p.parse().ok(),
            None if obbligatorio => None,
            None => Some(0),
        }
    };
    let mut v = semver::Version::new(numero(true)?, numero(false)?, numero(false)?);
    if let Some(p) = pre {
        v.pre = semver::Prerelease::new(p).ok()?;
    }
    Some(v)
}

/// La versione trovata viene prima della minima? Se una delle due non si legge, no.
pub(crate) fn troppo_vecchia(trovata: &str, minima: &str) -> bool {
    match (semver_di(trovata), semver_di(minima)) {
        (Some(t), Some(m)) => t < m,
        _ => false,
    }
}

/// La frase per la persona (va all'interfaccia, non a un modello: in italiano).
pub(crate) fn frase(nome: &str, trovata: &str, minima: &str) -> String {
    parola!("rust_versione_troppo_vecchia", trovata = trovata, nome = nome, minima = minima)
}

/// Il controllo al lancio: la frase se la CLI è troppo vecchia per la sua ricetta.
pub(crate) fn controlla(ricetta: &crate::recipe::Recipe, trovata: Option<&str>) -> Result<(), String> {
    match (trovata, ricetta.min_version.as_deref()) {
        (Some(t), Some(m)) if troppo_vecchia(t, m) => Err(frase(&ricetta.display_name, t, m)),
        _ => Ok(()),
    }
}

/// L'ultima versione letta di ogni CLI (dal rilevamento): il lancio non rilancia `--version` a ogni turno. Chi
/// aggiorna la CLI con l'app aperta la fa ricontrollare (Impostazioni › «Ricontrolla»), e il rilevamento la riscrive.
static VERSIONI: LazyLock<Mutex<HashMap<String, Option<String>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(crate) fn ricorda(cli: &str, versione: Option<String>) {
    if let Ok(mut m) = VERSIONI.lock() {
        m.insert(cli.to_string(), versione);
    }
}

/// `None` se la CLI non è ancora stata rilevata; `Some(None)` se c'è ma la versione non si legge.
pub(crate) fn ricordata(cli: &str) -> Option<Option<String>> {
    VERSIONI.lock().ok()?.get(cli).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn il_confronto_delle_versioni_anche_nelle_forme_strane() {
        // le soglie vere delle ricette
        assert!(troppo_vecchia("1.1.49", "1.1.50"));
        assert!(!troppo_vecchia("1.1.50", "1.1.50"));
        assert!(!troppo_vecchia("1.17.13", "1.1.50"), "17 > 1: si confrontano numeri, non lettere");
        assert!(troppo_vecchia("1.4.9", "1.5.0"));
        assert!(!troppo_vecchia("1.5.2", "1.5.0"));
        // le forme che scrivono le CLI
        assert!(troppo_vecchia("v1.0.3", "1.1.50"));
        assert!(troppo_vecchia("1.1", "1.1.50"), "1.1 vale 1.1.0");
        assert!(!troppo_vecchia("2", "1.1.50"), "2 vale 2.0.0");
        assert!(!troppo_vecchia("1.1.50.7", "1.1.50"), "la quarta parte non conta");
        assert!(!troppo_vecchia("1.1.50+abc", "1.1.50"), "la build non conta");
        // semver: la beta della minima viene prima della minima
        assert!(troppo_vecchia("1.1.50-beta", "1.1.50"));
        assert!(!troppo_vecchia("1.1.51-beta.2", "1.1.50"));
        // ciò che non si legge non chiude fuori nessuno
        assert!(!troppo_vecchia("dev", "1.1.50"));
        assert!(!troppo_vecchia("", "1.1.50"));
        assert!(!troppo_vecchia("1.x.3", "1.1.50"));
        assert!(!troppo_vecchia("1.0.3", "non-una-versione"));
    }

    #[test]
    fn al_lancio_una_cli_troppo_vecchia_non_parte_e_si_dice_perche() {
        let opencode = crate::recipe::get("opencode").unwrap();
        assert_eq!(opencode.min_version.as_deref(), Some("1.17.12"));
        assert_eq!(
            controlla(opencode, Some("1.0.3")).unwrap_err(),
            "La versione 1.0.3 di opencode è troppo vecchia per Reasonance: serve almeno la 1.17.12."
        );
        // la 1.17.11 non conosce `--auto` (la modalità autonoma), e opencode rifiuta le opzioni che non conosce
        assert!(controlla(opencode, Some("1.17.11")).is_err());
        assert!(controlla(opencode, Some("1.17.13")).is_ok());
        // Codex: `--dangerously-bypass-approvals-and-sandbox` dopo `exec resume` lo accetta dalla 0.79.0
        let codex = crate::recipe::get("codex").unwrap();
        assert!(controlla(codex, Some("0.78.0")).is_err());
        assert!(controlla(codex, Some("0.167.0")).is_ok());
        assert!(controlla(opencode, None).is_ok(), "versione sconosciuta: si lancia come prima");
        let agy = crate::recipe::get("antigravity").unwrap();
        assert!(controlla(agy, Some("1.4.0")).is_err());
        assert!(controlla(agy, Some("1.5.2")).is_ok());
        // una ricetta senza minima: nessun controllo
        let claude = crate::recipe::get("claude").unwrap();
        assert!(claude.min_version.is_none());
        assert!(controlla(claude, Some("0.0.1")).is_ok());
    }

    #[test]
    fn la_versione_ricordata_per_ogni_cli() {
        assert_eq!(ricordata("cli-di-prova-378"), None);
        ricorda("cli-di-prova-378", Some("1.0.3".into()));
        assert_eq!(ricordata("cli-di-prova-378"), Some(Some("1.0.3".into())));
        ricorda("cli-di-prova-378", None);
        assert_eq!(ricordata("cli-di-prova-378"), Some(None));
    }
}
