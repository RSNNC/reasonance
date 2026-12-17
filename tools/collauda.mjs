#!/usr/bin/env node
/**
 * `pnpm collauda` — il giro completo, in un comando solo, su qualunque sistema.
 *
 * Perché esiste: il giro sta scritto in `CLAUDE.md` come cinque comandi da ricordare a memoria, e
 * saltarne uno è già costato settimane di suite Playwright rossa mentre si dichiarava «verde
 * totale». Chiedere a chi compila su Windows di ricordarseli è chiedere che si ripeta.
 *
 * Due regole che lo rendono utile invece che comodo:
 *
 *  1. **Non si ferma al primo rosso.** Fermarsi mostra un difetto per giro; qui servono TUTTI, così
 *     chi collauda torna con l'elenco completo invece che con la prima cosa che è saltata.
 *  2. **Ciò che non gira lo DICE.** Un passo saltato (binario assente, strumento non installato) non
 *     è un passo verde: un salto silenzioso è esattamente il modo in cui una suite muore senza che
 *     nessuno se ne accorga.
 *
 * Uso:
 *   pnpm collauda              gira tutto e stampa il verdetto
 *   pnpm collauda --segnala    …e apre/AGGIORNA la issue del collaudo su GitHub (serve `gh`)
 *
 * Sulla segnalazione: **una sola issue per piattaforma**, aggiornata a ogni giro, non una per test.
 * Una rottura sola tinge di rosso venti test: venti issue per un bug sono rumore, ed è il modo più
 * rapido per insegnare a tutti a ignorare il tracker. La issue dice COSA è rosso; le issue vere —
 * una per causa, con la diagnosi — le apre chi triaga (o l'agente) leggendo il report.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// Le parti pure stanno a parte perché sono TESTATE (`node --test "tools/*.test.mjs"`): la prima
// versione del parser JUnit segnalava rosso un test verde, e non si era visto perché era stata
// provata solo su suite verdi.
import {
	fallitiDaJunit,
	fallitiDaCargo,
	titoloIssue,
	nomePiattaforma,
	corpoIssue,
	scegliIssue,
	decidiAzione,
	esitoUscita,
	precondizioneAppDaTempi
} from './collauda-lib.mjs';

const RADICE = join(dirname(fileURLToPath(import.meta.url)), '..');
const ESITI = join(RADICE, 'collaudo');
const SEGNALA = process.argv.includes('--segnala');

const PIATTAFORMA = nomePiattaforma(process.platform);
const TITOLO = titoloIssue(PIATTAFORMA);

/**
 * Il passo dell'app vera è l'unico che ha bisogno di qualcosa di già costruito. Qui si decide se ha
 * senso eseguirlo: `null` = si può, una stringa = il motivo per cui va SALTATO.
 *
 * ⚠️ Il controllo sull'età del binario non è pignoleria: Tauri incorpora il frontend a compile-time,
 * quindi un binario più vecchio della dist collauda una UI che non esiste più — e i test falliscono
 * per un motivo che non c'entra niente col codice. È successo alla prima esecuzione di questo
 * script, e sarebbe finito dritto in una issue falsa.
 */
function precondizioneApp() {
	const bin = join(
		RADICE,
		'apps/desktop/src-tauri/target/debug',
		process.platform === 'win32' ? 'reasonance.exe' : 'reasonance'
	);
	const dist = join(RADICE, 'apps/desktop/build/index.html');
	const quando = (f) => (existsSync(f) ? statSync(f).mtimeMs : null);
	// Il disco si legge qui; la decisione la prende la funzione pura, che è testata.
	return precondizioneAppDaTempi({ mtimeBinario: quando(bin), mtimeDist: quando(dist) });
}

/**
 * I passi. `precondizione` = una funzione che dice se il passo ha senso qui: se torna una stringa,
 * il passo è SALTATO (e detto a voce alta), non verde.
 */
const PASSI = [
	// Prima di tutto: gli strumenti di questo script. Se il parser degli esiti è rotto, tutto ciò
	// che viene dopo mente — ed è già successo.
	{ id: 'tools', titolo: 'Strumenti del collaudo', cmd: 'node --test "tools/*.test.mjs"' },
	{ id: 'lint', titolo: 'Lint (eslint + prettier)', cmd: 'pnpm lint' },
	{ id: 'check', titolo: 'Typecheck', cmd: 'pnpm check' },
	{
		id: 'vitest',
		titolo: 'Unit e componenti (vitest)',
		cmd: `pnpm -C apps/desktop exec vitest run --reporter=junit --outputFile=${join(ESITI, 'vitest.xml')}`,
		junit: join(ESITI, 'vitest.xml')
	},
	{
		id: 'cargo',
		titolo: 'Rust (cargo test)',
		cmd: 'cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --workspace'
	},
	{
		id: 'playwright',
		titolo: 'End-to-end (Playwright)',
		// 4 worker sull'app compilata (17/12/2026): i «falsi rossi a catena» che imponevano `--workers=1` erano la prima pagina
		// lenta del server di sviluppo a macchina carica; compilata, la suite passa da 70 a ~17 minuti (playwright.config.ts).
		// Non di più: qui il limite sono le CPU (~3-4 browser insieme).
		cmd: `pnpm -C apps/desktop exec playwright test --workers=4 --reporter=junit`,
		junitDaStdout: join(ESITI, 'playwright.xml')
	},
	{
		id: 'tauri',
		titolo: 'App reale (WebdriverIO + tauri-driver)',
		cmd: 'pnpm -C apps/desktop test:tauri',
		// È l'unico passo che tocca l'app VERA: senza, i flussi desktop (titlebar, dialoghi nativi,
		// pilota) non li collauda nessuno. Ed è il motivo per cui questo script esiste: chi compila
		// ha il binario fresco sotto mano, e da lì il collaudo è a un comando di distanza.
		precondizione: precondizioneApp
	},
	{
		id: 'tauri-senza-account',
		titolo: 'App reale, le prove coi finti server (casa di prova, nessun account)',
		// Il passo qui sopra le salta da sé, dentro file che risultano «passati»: fino all'08/11/2026 il giro diceva «22 su
		// 22» con 24 prove saltate. Qui ogni gruppo ha la sua casa e i suoi finti, e una prova saltata è rossa.
		cmd: 'node apps/desktop/e2e-tauri/senza-account.mjs',
		precondizione: () =>
			process.platform !== 'linux'
				? 'i finti sono script di shell e il lettore di schermo è AT-SPI: solo su Linux'
				: precondizioneApp()
	}
];

function esegui(passo) {
	process.stdout.write(`\n▶ ${passo.titolo}\n`);
	const r = spawnSync(passo.cmd, {
		cwd: RADICE,
		shell: true, // su Windows `pnpm`/`cargo` sono shim: senza shell non si trovano
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	});
	const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
	writeFileSync(join(ESITI, `${passo.id}.log`), output);
	if (passo.junitDaStdout) writeFileSync(passo.junitDaStdout, r.stdout ?? '');
	const codice = r.status ?? 1;
	console.log(codice === 0 ? '  ✅ verde' : `  ❌ rosso (uscita ${codice})`);
	return { codice, output };
}

function gh(args, input) {
	const r = spawnSync('gh', args, { encoding: 'utf8', input, shell: true });
	return { ok: (r.status ?? 1) === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

/** Il numero della issue del collaudo per questa piattaforma, se è già aperta. */
function issueAperta() {
	const r = gh([
		'issue',
		'list',
		'--state',
		'open',
		'--search',
		`"${TITOLO}" in:title`,
		'--json',
		'number,title',
		'--limit',
		'20'
	]);
	if (!r.ok) return null;
	return scegliIssue(r.out, TITOLO);
}

function segnala(rossi, saltati) {
	if (!gh(['--version']).ok) {
		console.log('\n⚠️  `gh` non è installato o non è autenticato: la issue non è stata toccata.');
		return;
	}
	const numeroIssue = issueAperta();
	const azione = decidiAzione({ rossi, saltati, numeroIssue });
	if (azione === 'niente') return;
	if (azione === 'chiudi') {
		gh([
			'issue',
			'close',
			String(numeroIssue),
			'--comment',
			`Il collaudo è tornato verde su ${PIATTAFORMA}.`
		]);
		console.log(`\n🟢 Il collaudo è verde: chiusa la issue #${numeroIssue}.`);
		return;
	}
	const tmp = join(ESITI, 'issue.md');
	writeFileSync(
		tmp,
		corpoIssue({
			piattaforma: PIATTAFORMA,
			rossi,
			saltati,
			platform: process.platform,
			node: process.version
		})
	);
	if (azione === 'aggiorna') {
		const r = gh(['issue', 'edit', String(numeroIssue), '--body-file', tmp]);
		console.log(
			r.ok
				? `
📝 Aggiornata la issue #${numeroIssue}.`
				: `
⚠️  Non sono riuscito ad aggiornarla: ${r.err}`
		);
	} else {
		const r = gh(['issue', 'create', '--title', TITOLO, '--body-file', tmp]);
		console.log(
			r.ok ? `\n📌 Aperta la issue: ${r.out}` : `\n⚠️  Non sono riuscito ad aprirla: ${r.err}`
		);
	}
}

// ── il giro ────────────────────────────────────────────────────────────────────────────────────
rmSync(ESITI, { recursive: true, force: true });
mkdirSync(ESITI, { recursive: true });
console.log(`Collaudo di Reasonance su ${PIATTAFORMA}. Non mi fermo al primo rosso.`);

const rossi = [];
const saltati = [];
for (const passo of PASSI) {
	// Un passo che non PUÒ girare non è né verde né rosso: si dice perché, e si va avanti. Farlo
	// girare comunque produrrebbe un rosso che non parla del prodotto — cioè una issue falsa.
	const motivo = passo.precondizione ? passo.precondizione() : null;
	if (motivo) {
		saltati.push({ ...passo, motivo });
		console.log(`\n▶ ${passo.titolo}\n  ⏭️  saltato — ${motivo}`);
		continue;
	}
	const { codice, output } = esegui(passo);
	if (codice === 0) continue;
	const file = passo.junit ?? passo.junitDaStdout;
	const falliti =
		passo.id === 'cargo'
			? fallitiDaCargo(output)
			: fallitiDaJunit(file && existsSync(file) ? readFileSync(file, 'utf8') : '');
	rossi.push({ ...passo, falliti });
}

console.log('\n───────────────────────────────');
if (rossi.length === 0 && saltati.length === 0) console.log('🟢 Tutto verde.');
else {
	for (const p of rossi) {
		console.log(`❌ ${p.titolo}${p.falliti.length ? ` — ${p.falliti.length} test rossi` : ''}`);
		for (const t of p.falliti.slice(0, 10)) console.log(`     ${t}`);
		if (p.falliti.length > 10) console.log(`     …e altri ${p.falliti.length - 10}`);
	}
	for (const p of saltati) console.log(`⏭️  ${p.titolo} — NON ha girato: ${p.motivo}`);
	console.log(`\nOutput completo in \`collaudo/\`.`);
}
if (!SEGNALA && rossi.length)
	console.log('\nPer aprire/aggiornare la issue del collaudo: `pnpm collauda --segnala`');
if (SEGNALA) segnala(rossi, saltati);

// L'uscita la decide `esitoUscita`: un passo SALTATO non fa verde, o «uscita 0» sarebbe una bugia.
process.exit(esitoUscita({ rossi, saltati }));
