/**
 * Le prove saltate che `senza-account.mjs` legge dall'uscita di WebdriverIO, e la riga con cui una prova dice PERCHÉ si salta
 * quando manca una CLI (#405).
 *
 * Il giro dell'app vera non lascia passare una prova saltata senza motivo (08/11/2026: «22 su 22» con 24 prove saltate dentro). Ma
 * una CLI che non è installata nel contenitore non è un difetto del prodotto né della prova: è un pezzo dell'ambiente che manca,
 * come dunst per le notifiche. Prima di questa riga le tre cose si confondevano: `istruzioni` saltava in silenzio, `antigravity`
 * (senza controllo) diventava rossa con «nessun Antigravity nel menu», e `collega` tornava dalla prova con un `return` e risultava
 * verde (7 prove «saltate senza motivo» e una rossa il 07-08/12/2026).
 *
 * Le tre classi, nell'ordine in cui si guardano:
 * - **CLI non installata** — la prova ha scritto `SALTATA (CLI non installata: <programma>): <titolo>`: non è rossa, e il giro la
 *   elenca in chiaro («non gira qui, perché manca …»);
 * - **da fare, con la sua issue** — il titolo nomina la issue della funzione che manca (`#359`);
 * - **senza motivo** — ogni altra: rossa.
 *
 * La riga di una CLI mancante vince sul numero di issue nel titolo: «Antigravity (#359): …» saltata perché `agy` non c'è NON è «da fare».
 */

/** L'inizio della riga che una prova scrive quando salta per una CLI che manca. */
export const SALTATA_PER_CLI = 'SALTATA (CLI non installata: ';

/** La riga intera, come la scrive `dichiaraSaltataPerCli` (aiuti.js). */
export const rigaSaltataPerCli = (programma, titolo) =>
	`${SALTATA_PER_CLI}${programma}): ${titolo}`;

/**
 * L'inizio della riga che una prova scrive quando la CLI c'è ma rifiuta il login FINTO della casa di prova (Claude Code 2.1.357: con le
 * credenziali claude.ai finte e un indirizzo suo dice «OAuth session expired and could not be refreshed» prima di mandare una richiesta,
 * archivio#438). Non è un difetto del prodotto né della prova: è la CLI che non si lascia più recitare. Né verde né rossa: saltata in chiaro.
 */
export const SALTATA_PER_LOGIN_FINTO = 'SALTATA (la CLI rifiuta il login finto: ';

/** La riga intera, come la scrive `saltaPerLoginFinto` (aiuti.js). */
export const rigaSaltataPerLoginFinto = (programma, titolo) =>
	`${SALTATA_PER_LOGIN_FINTO}${programma}): ${titolo}`;

/**
 * Le prove saltate nell'uscita di WebdriverIO.
 * Lo spec reporter scrive «- titolo» per ogni prova saltata (con il prefisso del suo lavoratore, `[0-0] `); l'uscita dal vivo dei
 * lavoratori porta le righe che le prove scrivono con `console.log`, con lo stesso prefisso.
 * @returns {{ perCli: {programma: string, titolo: string}[], perLoginFinto: {programma: string, titolo: string}[], daFare: string[], senzaMotivo: string[] }}
 */
export function classificaSaltate(uscita) {
	const saltate = [...uscita.matchAll(/^\[[^\]]+\]\s+- (.+)$/gm)].map((m) => m[1].trim());
	const dette = [
		...uscita.matchAll(/^\[[^\]]+\]\s+SALTATA \(CLI non installata: ([^)]+)\): (.+)$/gm)
	].map((m) => ({ programma: m[1].trim(), titolo: m[2].trim() }));
	const dettePerLogin = [
		...uscita.matchAll(/^\[[^\]]+\]\s+SALTATA \(la CLI rifiuta il login finto: ([^)]+)\): (.+)$/gm)
	].map((m) => ({ programma: m[1].trim(), titolo: m[2].trim() }));
	const perCli = [];
	const perLoginFinto = [];
	const daFare = [];
	const senzaMotivo = [];
	for (const t of saltate) {
		const d = dette.find((x) => x.titolo === t);
		const l = dettePerLogin.find((x) => x.titolo === t);
		if (d) perCli.push(d);
		else if (l) perLoginFinto.push(l);
		else if (/#\d+/.test(t)) daFare.push(t);
		else senzaMotivo.push(t);
	}
	// una prova che dice di essere saltata ma che lo spec reporter non elenca (il giro è caduto prima): non si perde, né si conta due volte
	for (const d of dette) if (!perCli.some((p) => p.titolo === d.titolo)) perCli.push(d);
	for (const l of dettePerLogin)
		if (!perLoginFinto.some((p) => p.titolo === l.titolo)) perLoginFinto.push(l);
	return { perCli, perLoginFinto, daFare, senzaMotivo };
}

/** Le CLI che mancano, senza ripetizioni, nell'ordine in cui sono comparse. */
export const cliMancanti = (perCli) => [...new Set(perCli.map((p) => p.programma))];
