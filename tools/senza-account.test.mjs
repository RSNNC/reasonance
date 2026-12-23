// Come `senza-account.mjs` legge le prove saltate dell'app vera (#405): una CLI che non è installata non è un rosso e non è un salto
// muto, e la prova lo dice in una riga che qui si legge. Senza l'app e senza account: sull'uscita di WebdriverIO com'è fatta davvero
// (quella del giro dell'08/12/2026 è in `uscitaDelGiro`, copiata dal suo log).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	classificaSaltate,
	cliMancanti,
	rigaSaltataPerCli,
	rigaSaltataPerLoginFinto
} from '../apps/desktop/e2e-tauri/saltate.mjs';

/** Un pezzo dell'uscita vera del giro dell'08/12/2026, quando agy, qwen e opencode non c'erano (`collaudo/tauri-senza-account.log`). */
const uscitaDelGiro = `
[0-0] RUNNING in undefined - file:///x/specs/istruzioni.e2e.js
[wry 0.57.1 linux #0-0]    ✓ Claude: il testo dalla sua porta, con la cartella e gli strumenti dell'anteprima
[wry 0.57.1 linux #0-0]    - Qwen: il testo dalla sua porta, con la cartella e gli strumenti dell'anteprima
[wry 0.57.1 linux #0-0]    - opencode: il testo dalla sua porta, con la cartella e gli strumenti dell'anteprima
[wry 0.57.1 linux #0-0]    - Antigravity: usa lo strumento dell'anteprima, senza chiedere il permesso, e ne riceve la risposta
[wry 0.57.1 linux #0-1]    ? Antigravity (#359): agy senza accesso risponde in un attimo, la chat offre «Collega Antigravity»
[wry 0.57.1 linux #0-1]    - Antigravity (#359): agy senza accesso risponde in un attimo, la chat offre «Collega Antigravity»
`;

test('senza la riga della prova, un salto per una CLI mancante resta quello che era: senza motivo, o «da fare» se il titolo nomina una issue', () => {
	const r = classificaSaltate(uscitaDelGiro);
	assert.equal(r.senzaMotivo.length, 3);
	assert.deepEqual(r.daFare, [
		'Antigravity (#359): agy senza accesso risponde in un attimo, la chat offre «Collega Antigravity»'
	]);
	assert.equal(r.perCli.length, 0);
});

test('una prova che dice «CLI non installata» non è né senza motivo né da fare', () => {
	const titolo = "Qwen: il testo dalla sua porta, con la cartella e gli strumenti dell'anteprima";
	const uscita = `
[0-0] ${rigaSaltataPerCli('qwen', titolo)}
[wry 0.57.1 linux #0-0]    - ${titolo}
[wry 0.57.1 linux #0-0]    - Una prova saltata e basta
`;
	const r = classificaSaltate(uscita);
	assert.deepEqual(r.perCli, [{ programma: 'qwen', titolo }]);
	assert.deepEqual(r.senzaMotivo, ['Una prova saltata e basta'], 'le altre saltate restano rosse');
});

test('una prova che dice «la CLI rifiuta il login finto» è saltata in chiaro: né senza motivo, né da fare, né una CLI mancante (archivio#438)', () => {
	const titolo = 'dopo la risposta: le due finestre, prima quella che si rinnova prima (#354)';
	const r = classificaSaltate(`
[0-0] ${rigaSaltataPerLoginFinto('claude', titolo)}
[wry 0.57.1 linux #0-0]    - ${titolo}
[wry 0.57.1 linux #0-0]    - Una prova saltata e basta
`);
	assert.deepEqual(r.perLoginFinto, [{ programma: 'claude', titolo }]);
	assert.deepEqual(r.perCli, []);
	assert.deepEqual(r.daFare, [], 'il numero della issue nel titolo non la fa «da fare»');
	assert.deepEqual(r.senzaMotivo, ['Una prova saltata e basta'], 'le altre saltate restano rosse');
	// senza il «-» dello spec reporter (il giro è caduto prima) non si perde e non si conta due volte
	assert.equal(
		classificaSaltate(`[0-0] ${rigaSaltataPerLoginFinto('claude', titolo)}\n`).perLoginFinto.length,
		1
	);
});

test('la CLI mancante vince sulla issue nel titolo: «Antigravity (#359)» senza agy non è «da fare»', () => {
	const titolo = 'Antigravity (#359): agy senza accesso risponde in un attimo';
	const r = classificaSaltate(`
[0-1] ${rigaSaltataPerCli('agy', titolo)}
[wry 0.57.1 linux #0-1]    - ${titolo}
`);
	assert.deepEqual(r.daFare, []);
	assert.deepEqual(r.perCli, [{ programma: 'agy', titolo }]);
});

test('una riga di CLI mancante senza il «-» dello spec reporter (il giro è caduto prima) non si perde e non si conta due volte', () => {
	const titolo = 'opencode: il ragionamento arriva nell’Attività, non in chat';
	const sola = classificaSaltate(`[0-0] ${rigaSaltataPerCli('opencode', titolo)}\n`);
	assert.equal(sola.perCli.length, 1);
	const doppia = classificaSaltate(
		`[0-0] ${rigaSaltataPerCli('opencode', titolo)}\n[wry 0.57.1 linux #0-0]    - ${titolo}\n`
	);
	assert.equal(doppia.perCli.length, 1);
});

test('le CLI mancanti si dicono una volta sola, nell’ordine in cui sono comparse', () => {
	assert.deepEqual(
		cliMancanti([
			{ programma: 'qwen', titolo: 'a' },
			{ programma: 'opencode', titolo: 'b' },
			{ programma: 'qwen', titolo: 'c' }
		]),
		['qwen', 'opencode']
	);
});

test('le prove dei gruppi di senza-account.mjs dicono «CLI non installata» con itConCli o saltaPerCli, e nessuna salta in silenzio', async () => {
	// Un `it.skip` o un `return` per una CLI che manca tornerebbe a essere un salto muto, o peggio una prova verde che non ha provato
	// niente (`collega` tornava con un `return` e risultava verde). Vale per le prove che `senza-account.mjs` lancia: le altre del
	// passo `test:tauri` si saltano da sole per un account o un finto che mancano, e quel passo non le conta rosse.
	const radice = join(import.meta.dirname, '../apps/desktop/e2e-tauri');
	const lanciatore = readFileSync(join(radice, 'senza-account.mjs'), 'utf8');
	const nomi = [...lanciatore.matchAll(/specs:\s*\[([^\]]*)\]/g)].flatMap((m) =>
		[...m[1].matchAll(/'([a-z-]+)'/g)].map((n) => n[1])
	);
	assert.ok(
		nomi.length >= 10,
		`i gruppi di senza-account.mjs dovrebbero nominare le loro prove: ${nomi}`
	);
	const cattivi = [];
	for (const n of nomi) {
		const testo = readFileSync(join(radice, 'specs', `${n}.e2e.js`), 'utf8');
		if (/\bsulPath\([^)]*\)\s*\?\s*it\s*:\s*it\.skip/.test(testo))
			cattivi.push(`${n}: (sulPath ? it : it.skip)`);
		if (/non è installata[^\n]*\n[^\n]*return;/.test(testo))
			cattivi.push(`${n}: «non è installata» e poi return`);
		if (
			/\.skip\(\)/.test(testo) &&
			/sulPath|which/.test(testo) &&
			!/saltaPerCli|itConCli/.test(testo)
		)
			cattivi.push(`${n}: this.skip() senza dire perché`);
	}
	assert.deepEqual(
		cattivi,
		[],
		'una CLI che manca si dice con itConCli/saltaPerCli, non con un salto muto'
	);
});

test('senza-account.mjs: --solo con un nome che non c’è esce con 2 e dice quali ci sono', () => {
	// il turno (`turno.mjs`) è di tutto il computer: la prova ne usa uno suo, così non aspetta un giro vero che sia in corso
	const r = spawnSync('node', ['apps/desktop/e2e-tauri/senza-account.mjs', '--solo', 'nonesiste'], {
		cwd: new URL('..', import.meta.url),
		encoding: 'utf8',
		env: {
			...process.env,
			REASONANCE_APP_VERA_LOCK: join(tmpdir(), `reasonance-turno-prova-${process.pid}.lock`)
		}
	});
	if (process.platform !== 'linux') return;
	assert.equal(r.status, 2);
	assert.match(r.stdout, /«nonesiste» non c'è\. Ci sono: .*accesso-perso.*atspi/);
});

test('una foto in una cartella che non c’è (un clone nuovo, `screenshot-app-test/` è fuori da git) la crea, e wdio.conf.js la usa per ogni foto', async () => {
	const { creaLaCartellaDellaFoto } = await import('../apps/desktop/e2e-tauri/foto.mjs');
	const radice = mkdtempSync(join(tmpdir(), 'reasonance-foto-'));
	const foto = join(radice, 'screenshot-app-test', '376', 'vera-01-immagine.png');
	assert.equal(existsSync(join(radice, 'screenshot-app-test')), false);
	creaLaCartellaDellaFoto(foto);
	assert.equal(existsSync(join(radice, 'screenshot-app-test', '376')), true);
	creaLaCartellaDellaFoto(foto); // già c'è: nessun errore
	// la prova dell'app vera `file-nelle-risposte` cadeva con «directory (…/screenshot-app-test/376) doesn't exist»: ogni
	// `saveScreenshot` passa da lì, qualunque prova lo chiami
	const conf = readFileSync(
		join(import.meta.dirname, '../apps/desktop/e2e-tauri/wdio.conf.js'),
		'utf8'
	);
	assert.match(
		conf,
		/overwriteCommand\('saveScreenshot'[\s\S]*creaLaCartellaDellaFoto\(percorso\)/
	);
});

test('il lettore di schermo di prova, senza pyatspi, non gira e lo dice (uscita 3), prima di accendere qualunque cosa', () => {
	// 07/12/2026: fuori da `collauda-senza-schermo.sh` il Python di sistema non ha pyatspi, l'ascoltatore moriva in silenzio e il giro
	// cadeva con quattro «✗» senza causa (e con un «✓» sul controllo negativo, che su un elenco vuoto passa sempre). Con /bin/false al
	// posto del Python l'import fallisce: lo script deve uscire con 3 e nominare pyatspi, senza lanciare bus, app né WebDriver.
	if (process.platform !== 'linux') return;
	const r = spawnSync('bash', ['apps/desktop/e2e-tauri/ascolto-atspi/ascolta.sh'], {
		cwd: new URL('..', import.meta.url),
		encoding: 'utf8',
		env: { ...process.env, REASONANCE_ATSPI_PYTHON: '/bin/false' },
		timeout: 20_000
	});
	assert.equal(r.status, 3, `${r.stdout}${r.stderr}`);
	assert.match(r.stdout, /non gira qui: manca pyatspi per \/bin\/false/);
	assert.doesNotMatch(r.stdout, /registri in /, 'non doveva cominciare');
});

test('due giri dell’app vera non partono insieme: il secondo dice che aspetta e riparte quando il primo ha finito', async () => {
	// 08/12/2026: `collega` «Codex … si aspetta il browser» cadeva nel giro intero e passava da sola. Due `codex login` insieme si
	// cancellano a vicenda sulla porta 1455 («Login cancelled», da qualunque casa): affiancando due giri di `collega` uno dei due cadeva
	// 4 volte su 6, con la pagina che diceva «Non sono riuscito a collegare Codex». Il turno (`turno.mjs`, un `flock`) li mette in fila.
	if (process.platform !== 'linux' || spawnSync('flock', ['--version']).error) return;
	const lock = join(mkdtempSync(join(tmpdir(), 'reasonance-turno-')), 'turno.lock');
	// l'altro giro: tiene il turno per 3 secondi
	const altro = spawn('flock', [lock, 'sleep', '3'], { stdio: 'ignore' });
	const preso = Date.now() + 5000;
	while (spawnSync('flock', ['-n', lock, 'true']).status === 0) {
		assert.ok(Date.now() < preso, "l'altro giro non ha preso il turno");
		await new Promise((ok) => setTimeout(ok, 50));
	}
	const inizio = Date.now();
	const r = spawnSync('node', ['apps/desktop/e2e-tauri/senza-account.mjs', '--solo', 'nonesiste'], {
		cwd: new URL('..', import.meta.url),
		encoding: 'utf8',
		env: { ...process.env, REASONANCE_APP_VERA_LOCK: lock, REASONANCE_APP_VERA_IN_TURNO: '' }
	});
	const attesa = Date.now() - inizio;
	await new Promise((ok) => altro.on('close', ok));
	assert.match(r.stdout, /Un altro giro dell'app vera è in corso su questo computer/);
	assert.match(r.stdout, /Aspetto il mio turno/);
	assert.match(r.stdout, /«nonesiste» non c'è/, 'dopo il turno il giro è ripartito da capo');
	assert.equal(r.status, 2);
	assert.ok(attesa >= 1500, `non ha aspettato (${attesa} ms)`);
	// senza nessuno in giro non si aspetta e non si dice niente
	const libero = spawnSync(
		'node',
		['apps/desktop/e2e-tauri/senza-account.mjs', '--solo', 'nonesiste'],
		{
			cwd: new URL('..', import.meta.url),
			encoding: 'utf8',
			env: { ...process.env, REASONANCE_APP_VERA_LOCK: lock, REASONANCE_APP_VERA_IN_TURNO: '' }
		}
	);
	assert.doesNotMatch(libero.stdout, /Aspetto il mio turno/);
	assert.equal(libero.status, 2);
});
