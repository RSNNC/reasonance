//! La regola del progetto (16/07/2026, #264): tutto ciò che Reasonance manda ai modelli è in INGLESE — descrizioni
//! degli strumenti, nomi e descrizioni dei parametri, istruzioni. L'italiano è la lingua del progetto e della persona.
//! Era scritta in `CLAUDE.md` da luglio, ma il codice di prima era rimasto in italiano fino al 05/11/2026: questa
//! prova è la guardia, e passa in rassegna tutti gli strumenti offerti ai modelli.

#[cfg(test)]
mod tests {
	use serde_json::Value;

	/// La parola che fa sembrare italiano un testo, se c'è: lettere accentate, o parole comuni che in inglese non
	/// esistono. Un'euristica, ma tarata sui testi veri di prima (che l'avrebbero presa tutti).
	fn sembra_italiano(testo: &str) -> Option<String> {
		if let Some(c) = testo.chars().find(|c| "àèéìòùÀÈÉÌÒÙ".contains(*c)) {
			return Some(c.to_string());
		}
		const PAROLE: &[&str] = &[
			"il", "lo", "la", "le", "gli", "di", "del", "della", "delle", "dello", "dei", "degli", "che", "per",
			"una", "uno", "con", "alla", "nella", "sono", "oppure", "cartella", "percorso", "testo", "nome",
			"ruolo", "contenuto", "pagina", "legge", "scrive", "clicca", "esegue", "cerca", "elenca", "carica",
			"attende", "fotografa", "cattura", "sostituisce", "crea", "ometti", "usalo", "riferimento", "rete",
			"quieta", "volte", "compare", "trovato", "mancante", "sconosciuto", "fallito", "anteprima", "corpo",
		];
		testo
			.split(|c: char| !c.is_alphabetic())
			.map(str::to_lowercase)
			.find(|p| PAROLE.contains(&p.as_str()))
	}

	/// Tutti i testi che uno schema JSON mostra al modello: i nomi dei parametri e le loro descrizioni.
	fn testi_dello_schema(schema: &Value, out: &mut Vec<(String, String)>) {
		if let Some(props) = schema.get("properties").and_then(Value::as_object) {
			for (nome, p) in props {
				out.push(("nome del parametro".into(), nome.clone()));
				if let Some(d) = p.get("description").and_then(Value::as_str) {
					out.push((format!("descrizione di {nome}"), d.to_string()));
				}
				testi_dello_schema(p, out);
			}
		}
	}

	#[test]
	fn gli_strumenti_offerti_ai_modelli_sono_in_inglese() {
		let mut controllati = 0;
		let mut sbagli = Vec::new();
		let browser = crate::pilot_bridge::specs()
			.into_iter()
			.map(|s| (s.name, s.description, s.input_schema));
		let canale_api = crate::agent_tools::specs()
			.into_iter()
			.map(|s| (s.name, s.description, s.input_schema));
		for (nome, descrizione, schema) in browser.chain(canale_api) {
			let mut testi = vec![("descrizione".to_string(), descrizione.to_string())];
			testi_dello_schema(&schema, &mut testi);
			for (dove, testo) in testi {
				controllati += 1;
				if let Some(p) = sembra_italiano(&testo) {
					sbagli.push(format!("{nome} → {dove}: «{p}» in {testo:?}"));
				}
				if dove == "nome del parametro"
					&& !testo.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
				{
					sbagli.push(format!("{nome} → il parametro {testo:?} non è in snake_case"));
				}
			}
		}
		assert!(controllati > 40, "troppo pochi testi controllati: {controllati}");
		assert!(sbagli.is_empty(), "testo verso i modelli non in inglese (#264):\n{}", sbagli.join("\n"));
	}

	/// Le frasi tra virgolette di un sorgente, fuori dai commenti, dai messaggi di diagnostica e dalle prove.
	fn frasi_del_sorgente(sorgente: &str) -> Vec<String> {
		let codice = sorgente.split("#[cfg(test)]").next().unwrap_or(sorgente);
		let mut out = Vec::new();
		for riga in codice.lines() {
			let r = riga.trim_start();
			if r.starts_with("//") || r.contains("eprintln!") || r.contains("println!") {
				continue;
			}
			let mut dentro = false;
			let mut prima = '\0';
			let mut frase = String::new();
			for c in r.chars() {
				if c == '"' && prima != '\\' {
					if dentro {
						out.push(std::mem::take(&mut frase));
					}
					dentro = !dentro;
				} else if dentro {
					frase.push(c);
				}
				prima = c;
			}
		}
		out
	}

	#[test]
	fn le_risposte_ai_modelli_sono_in_inglese() {
		// i file che rispondono ai modelli: strumenti del browser e del canale API, il server MCP, la cattura
		let sorgenti = [
			("pilot_bridge.rs", include_str!("pilot_bridge.rs")),
			("agent_tools.rs", include_str!("agent_tools.rs")),
			("mcp_server.rs", include_str!("mcp_server.rs")),
			("pilot_vision.rs", include_str!("pilot_vision.rs")),
			("istruzioni.rs", include_str!("istruzioni.rs")),
		];
		let mut sbagli = Vec::new();
		for (file, sorgente) in sorgenti {
			// una parola sola è una chiave (il protocollo interno con l'anteprima: «clicca», «testo»), non una frase per
			// il modello; i nomi dei parametri li controlla l'altra prova
			for frase in frasi_del_sorgente(sorgente).into_iter().filter(|f| f.contains(' ')) {
				if let Some(p) = sembra_italiano(&frase) {
					sbagli.push(format!("{file}: «{p}» in {frase:?}"));
				}
			}
		}
		assert!(sbagli.is_empty(), "frasi verso i modelli non in inglese (#264):\n{}", sbagli.join("\n"));
	}

	#[test]
	fn le_istruzioni_ai_modelli_sono_in_inglese() {
		// i testi interi, come arrivano (#261): le costanti vanno a capo, e la rassegna dei sorgenti riga per riga non le
		// legge intere
		use crate::istruzioni::{del_server_mcp, per_il_modello, Contesto};
		let testi = [
			per_il_modello(&Contesto { cartella: Some("/home/a/sito"), anteprima: true, chiavi: true }),
			per_il_modello(&Contesto { cartella: None, anteprima: false, chiavi: false }),
			del_server_mcp(),
		];
		for testo in testi {
			for frase in testo.split_inclusive(['.', ':', '\n']) {
				assert_eq!(sembra_italiano(frase), None, "frase non in inglese: {frase:?}");
			}
		}
	}

	#[test]
	fn la_guardia_riconosce_l_italiano_di_prima_e_lascia_passare_l_inglese() {
		// i testi veri di prima della #264: la guardia li avrebbe presi tutti
		for vecchio in [
			"Fotografa l'anteprima come albero di accessibilità",
			"Clicca l'elemento indicato dal suo riferimento @eN.",
			"Legge un file di testo della cartella di progetto.",
			"Il testo da scrivere.",
			"contenuto",
			"rete_quieta",
		] {
			assert!(sembra_italiano(vecchio).is_some(), "la guardia non riconosce {vecchio:?}");
		}
		for nuovo in [
			"Capture the live preview the user is looking at as an accessibility tree.",
			"Run a shell command in the project folder and return its output.",
			"The @eN reference from browser_snapshot.",
			"Expected role (button, link, textbox…).",
		] {
			assert_eq!(sembra_italiano(nuovo), None, "falso allarme su {nuovo:?}");
		}
	}
}
