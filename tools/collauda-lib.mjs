/**
 * Le parti PURE di `pnpm collauda`: lettura degli esiti e composizione della issue.
 *
 * Stanno qui e non nello script perché uno strumento di collaudo che non è collaudato non serve a
 * niente — e la prima versione lo ha dimostrato: il parser JUnit segnalava rosso un test VERDE e si
 * perdeva quello davvero fallito. Non si era visto perché era stato provato solo su suite verdi,
 * dove non c'è nessun `<failure>` da sbagliare. Ora i test stanno in `collauda.test.mjs`
 * (`node --test tools/`).
 */

/** Entità XML → testo. I nomi dei test contengono virgolette e `&` più spesso di quanto si creda. */
export function decodeXml(s) {
	return s
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, '&');
}

/**
 * I nomi dei test FALLITI in un JUnit XML.
 *
 * ⚠️ Un test verde è `<testcase … />`, auto-chiuso: **non ha un `</testcase>`**. La versione ingenua
 * («prendi tutto fino al prossimo `</testcase>`») per un verde finiva a pescare il corpo del test
 * SUCCESSIVO — marcando rosso il verde e saltando il rosso vero. Qui ogni tag si guarda per conto
 * suo, e il corpo si cerca solo se il tag è davvero aperto.
 */
export function fallitiDaJunit(xml) {
	if (!xml) return [];
	const falliti = [];
	const tag = /<testcase\b([^>]*)>/g;
	let m;
	while ((m = tag.exec(xml))) {
		const attributi = m[1];
		const nome = /\bname="([^"]*)"/.exec(attributi);
		if (!nome) continue;
		// Auto-chiuso = nessun corpo = verde (o `skipped`, che non è un fallimento).
		if (attributi.trimEnd().endsWith('/')) continue;
		const fine = xml.indexOf('</testcase>', tag.lastIndex);
		const corpo = fine === -1 ? xml.slice(tag.lastIndex) : xml.slice(tag.lastIndex, fine);
		if (/<(failure|error)\b/.test(corpo)) falliti.push(decodeXml(nome[1]));
	}
	return falliti;
}

/** I test falliti dall'output di `cargo test` (niente JUnit senza cargo-nextest). */
export function fallitiDaCargo(output) {
	if (!output) return [];
	const falliti = [];
	const re = /^test (\S+) \.\.\. FAILED$/gm;
	let m;
	while ((m = re.exec(output))) falliti.push(m[1]);
	return falliti;
}

/**
 * Il titolo della issue del collaudo. **Stabile**: niente date né numeri di run, o la
 * deduplicazione — che cerca il titolo ESATTO — ne aprirebbe una nuova a ogni giro.
 */
export function titoloIssue(piattaforma) {
	return `🔴 Collaudo ${piattaforma}: la suite è rossa`;
}

/** Il nome umano della piattaforma (finisce nel titolo: vedi sopra). */
export function nomePiattaforma(platform) {
	return { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[platform] ?? platform;
}

/** Il corpo della issue: cosa è rosso, cosa non ha girato, dove guardare. */
export function corpoIssue({ piattaforma, rossi, saltati, platform, node }) {
	const righe = [
		`Il giro completo è rosso su **${piattaforma}**.`,
		'',
		"> Aggiornata automaticamente da `pnpm collauda --segnala`: rispecchia sempre l'ULTIMO giro e",
		"> si chiude da sola quando torna verde. **Non è una diagnosi**: è l'elenco di cosa è rosso.",
		'> Le issue vere — una per causa, con file:riga — si aprono da qui, leggendo il report.',
		''
	];
	for (const p of rossi) {
		righe.push(`### ❌ ${p.titolo}`, '');
		if (p.falliti.length) {
			righe.push(...p.falliti.slice(0, 30).map((t) => `- \`${t}\``));
			if (p.falliti.length > 30) righe.push(`- …e altri ${p.falliti.length - 30}`);
		} else {
			righe.push("Nessun test nominato: il passo è uscito male per conto suo (vedi l'output).");
		}
		righe.push('', `Output completo: \`collaudo/${p.id}.log\``, '');
	}
	if (saltati.length) {
		righe.push('### ⏭️ Saltati (NON verdi)', '');
		for (const p of saltati) righe.push(`- **${p.titolo}** — ${p.motivo}`);
		righe.push('');
	}
	righe.push('---', '', `Sistema: \`${platform}\` · Node \`${node}\``);
	return righe.join('\n');
}

// ── le DECISIONI ───────────────────────────────────────────────────────────────────────────────
// Stanno qui, pure e testabili, perché sono i punti dove un bug fa danno vero: il parsing sbagliato
// nomina il test sbagliato, ma una decisione sbagliata tocca la issue sbagliata.

/**
 * Il numero della issue del collaudo di QUESTA piattaforma, fra i risultati di `gh issue list`.
 *
 * ⚠️ La ricerca di `gh` è **fuzzy**: cercando «🔴 Collaudo Windows: la suite è rossa» torna anche la
 * issue di Linux, e senza il confronto ESATTO il collaudo di una piattaforma aggiornerebbe — o
 * peggio, chiuderebbe — la issue di un'altra. È il guasto peggiore che questo strumento possa fare.
 */
export function scegliIssue(risultatiGh, titolo) {
	let lista;
	try {
		lista = typeof risultatiGh === 'string' ? JSON.parse(risultatiGh) : risultatiGh;
	} catch {
		return null; // `gh` non ha risposto JSON: meglio nessuna issue che quella sbagliata
	}
	if (!Array.isArray(lista)) return null;
	const trovata = lista.find((i) => i && i.title === titolo);
	return trovata && typeof trovata.number === 'number' ? trovata.number : null;
}

/**
 * Cosa fare con la issue del collaudo, dato l'esito del giro e se la issue è già aperta.
 *
 * `chiudi` solo se il giro è DAVVERO verde: un passo saltato non è un successo, e chiudere la issue
 * perché «non è rosso» direbbe che va tutto bene quando invece qualcosa non è stato collaudato.
 */
export function decidiAzione({ rossi, saltati = [], numeroIssue }) {
	const verde = rossi.length === 0 && saltati.length === 0;
	if (verde) return numeroIssue ? 'chiudi' : 'niente';
	if (rossi.length === 0) return numeroIssue ? 'aggiorna' : 'niente'; // solo saltati: non si apre
	return numeroIssue ? 'aggiorna' : 'apri';
}

/**
 * Il codice d'uscita del collaudo. **Un passo saltato non fa verde**: chi collauda deve sapere che
 * qualcosa non è stato provato, o «uscita 0» diventa una bugia.
 */
export function esitoUscita({ rossi, saltati }) {
	return rossi.length + saltati.length === 0 ? 0 : 1;
}

/**
 * Il passo dell'app vera ha senso qui? `null` = sì; una stringa = il motivo per cui va saltato.
 *
 * ⚠️ Il controllo sull'età non è pignoleria: Tauri incorpora il frontend a **compile-time**, quindi
 * un binario più vecchio della dist collauda una UI che non esiste più, e i test falliscono per un
 * motivo che non c'entra col codice. È successo alla prima esecuzione dello script, e sarebbe finito
 * dritto in una issue falsa.
 *
 * Riceve gli `mtime` (o `null` se il file non c'è) invece di leggere il disco: così è verificabile.
 */
export function precondizioneAppDaTempi({ mtimeBinario, mtimeDist }) {
	if (mtimeBinario == null) {
		return 'il binario non è stato buildato — prima `pnpm -C apps/desktop build:debug`';
	}
	if (mtimeDist != null && mtimeDist > mtimeBinario) {
		return 'il binario è più VECCHIO della dist: Tauri incorpora il frontend a compile-time, quindi collauderesti una UI vecchia — ricompila con `pnpm build && pnpm -C apps/desktop build:debug`';
	}
	return null;
}
