#!/usr/bin/env node
/**
 * Le prove dell'app vera che girano senza account, coi finti server, ognuna nella sua casa di prova.
 *
 * Perché esiste (08/11/2026): `pnpm collauda` lanciava `test:tauri` senza casa di prova, e le prove che la chiedono si
 * saltavano da sole, dentro file che risultavano «passati». Il verdetto diceva «22 su 22» con 24 prove saltate (il giro da
 * utente sull'app vera l'ha trovato). Qui ogni gruppo ha la sua casa e i suoi finti, come dicono README.md e l'intestazione
 * di ogni prova, e **una prova saltata è un rosso**: se una manca, il giro lo dice.
 *
 * Restano fuori, e il giro lo stampa: la prova di Codex in `modelli-cli` (usa l'account ChatGPT di chi la lancia),
 * `pilot-vision`, `cambio-modello`, `cli-lasciate`, `guard`, `account-veri` e `quanto-resta-vere` (mandano richieste a Claude vero, con l'abbonamento di chi
 * le lancia: `REASONANCE_E2E_AGENT=1`, solo al passo 6 del porting, D21). Solo Linux: i finti sono script di shell, e il lettore di
 * schermo è AT-SPI.
 *
 * Uso: node apps/desktop/e2e-tauri/senza-account.mjs   (dal binario `pnpm -C apps/desktop build:debug`, con un display)
 *
 * Una prova sola, o poche, con la stessa casa e gli stessi finti del giro intero (#405: per dire se un rosso è stabile bisogna
 * poterlo rilanciare da solo, nelle condizioni in cui è rosso): `--solo accesso-perso,collega`. I nomi sono quelli dei file di
 * `specs/` e dei quattro passi che non sono WebdriverIO: `atspi`, `notifiche`, `dialoghi`, `microfono`.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { classificaSaltate, cliMancanti } from './saltate.mjs';
import { nelMioTurno } from './turno.mjs';

const DESKTOP = resolve(import.meta.dirname, '..');
const casa = (nome) => mkdtempSync(join(tmpdir(), `reasonance-e2e-${nome}-`));

/** `cd <progetto> && reasonance .` in una copia fresca di un progetto di `progetti/` (la giornata tipo dal terminale). */
function giornataDalTerminale(nome = 'sito-statico') {
	// una copia fresca del progetto, com'è sul computer di una persona: nessun file di prova dentro
	const radice = casa('giornata');
	const progetto = join(radice, nome);
	// `orto` è una cartella vuota (chi comincia da zero); `pratiche-di-casa` si riempie dei documenti fabbricati (`documentiDiCasa`)
	if (nome === 'orto' || nome === 'pratiche-di-casa') mkdirSync(progetto);
	else cpSync(join(import.meta.dirname, 'progetti', nome), progetto, { recursive: true });
	// il «browser del sistema»: un `xdg-open` finto, primo nel PATH, che annota che cosa gli si chiede di aprire
	const d = casa('apri');
	writeFileSync(join(d, 'xdg-open'), '#!/bin/sh\necho "$*" >> "$(dirname "$0")/aperti.log"\n');
	chmodSync(join(d, 'xdg-open'), 0o755);
	// `cd sito-statico && reasonance .`: un lanciatore che entra nel progetto e avvia l'app; l'app ha la cartella di lavoro
	// del progetto, l'argomento è «.». Il driver delle prove (tauri-driver, WebKitWebDriver) resta fuori dal progetto: ascolta
	// su loopback, e con la cwd del progetto la ricerca dei server lo prenderebbe per il sito (visto il 17/12/2026), cosa che
	// sul computer di una persona non c'è.
	const binario = resolve(DESKTOP, 'src-tauri/target/debug/reasonance');
	const lanciatore = join(d, 'reasonance');
	writeFileSync(lanciatore, `#!/bin/sh\ncd '${progetto}' || exit 1\nexec '${binario}' "$@"\n`);
	chmodSync(lanciatore, 0o755);
	return {
		REASONANCE_E2E_HOME: casa('casa'),
		REASONANCE_E2E_ISTRUZIONI: '1',
		REASONANCE_E2E_GIORNATA: progetto,
		REASONANCE_E2E_DA_FUORI: radice,
		REASONANCE_E2E_BINARIO: lanciatore,
		REASONANCE_E2E_ARGOMENTI: JSON.stringify(['.']),
		REASONANCE_E2E_APRI: join(d, 'aperti.log'),
		PATH: `${d}:${process.env.PATH}`
	};
}

/**
 * La cartella dei documenti di casa (`cd ~/Documenti/pratiche-di-casa && reasonance .`): ciò che ha sul computer chi non fa siti,
 * un curriculum in Word, un PDF vecchio, il CSV della banca e un foglio dei mesi. Fabbricati a ogni giro (`e2e/fixtures/documenti.ts`,
 * gli stessi del percorso del design system), così nella repo non ci sono file binari.
 */
async function documentiDiCasa(cartella) {
	const d = await import('../e2e/fixtures/documenti.ts');
	writeFileSync(join(cartella, 'curriculum.docx'), await d.curriculum());
	writeFileSync(join(cartella, 'curriculum-2019.pdf'), d.curriculumVecchio());
	writeFileSync(join(cartella, 'movimenti-2026.csv'), d.movimenti());
	writeFileSync(join(cartella, 'totali-per-mese.xlsx'), await d.totaliPerMese());
}

const GRUPPI = [
	{
		nome: 'le istruzioni, i file, il ritorno, Antigravity e il giro da utente (finto modello e finto Gemini)',
		specs: [
			'istruzioni',
			'ripristino',
			'file-nelle-risposte',
			'anteprime',
			'antigravity',
			'giro-utente',
			'account-chat',
			'coautore',
			'chiave-api',
			'livello-ragionamento',
			'codex-app-server',
			'ferma-ripresa'
		],
		env: () => {
			// il «programma del computer»: un `xdg-open` finto, primo nel PATH, che annota che cosa gli si chiede di aprire
			const d = casa('apri');
			writeFileSync(join(d, 'xdg-open'), '#!/bin/sh\necho "$*" >> "$(dirname "$0")/aperti.log"\n');
			chmodSync(join(d, 'xdg-open'), 0o755);
			// un `agy` che, finché c'è il file `agy-lento`, tarda a partire e poi passa tutto all'agy vero: per premere «Ferma»
			// prima che agy scriva il suo primo evento (l'id della conversazione lo scrive subito, prima del modello; #442)
			const agy = spawnSync('sh', ['-c', 'command -v agy'], { encoding: 'utf8' }).stdout.trim();
			if (agy) {
				writeFileSync(
					join(d, 'agy'),
					`#!/bin/sh\n[ -f "$(dirname "$0")/agy-lento" ] && sleep 20\nexec '${agy}' "$@"\n`
				);
				chmodSync(join(d, 'agy'), 0o755);
			}
			return {
				REASONANCE_E2E_HOME: casa('casa'),
				REASONANCE_E2E_ISTRUZIONI: '1',
				REASONANCE_E2E_ANTIGRAVITY: '1',
				REASONANCE_E2E_APRI: join(d, 'aperti.log'),
				REASONANCE_E2E_AGY_LENTO: join(d, 'agy-lento'),
				PATH: `${d}:${process.env.PATH}`
			};
		}
	},
	{
		nome: "collegare le CLI, l'accesso perso e gli account (nessun browser si apre)",
		specs: ['collega', 'accesso-perso', 'account'],
		env: () => ({
			REASONANCE_E2E_HOME: casa('collega'),
			REASONANCE_E2E_COLLEGA: '1',
			BROWSER: '/bin/true'
		})
	},
	{
		nome: 'un Codex senza `app-server` (un codex finto alla 0.150.0, primo nel PATH, che passa il resto al Codex vero): il ripiego su exec (#421)',
		specs: ['codex-ripiego'],
		env: () => {
			const d = casa('codex-vecchio');
			const vero = spawnSync('which', ['codex'], { encoding: 'utf8' }).stdout.trim();
			writeFileSync(
				join(d, 'codex'),
				'#!/bin/sh\necho "$*" >> "$(dirname "$0")/lanciato.log"\n' +
					'if [ "$1" = "--version" ]; then echo "codex-cli 0.150.0"; exit 0; fi\n' +
					(vero ? `exec '${vero}' "$@"\n` : 'exit 1\n')
			);
			chmodSync(join(d, 'codex'), 0o755);
			return {
				REASONANCE_E2E_HOME: casa('casa'),
				REASONANCE_E2E_ISTRUZIONI: '1',
				REASONANCE_E2E_CODEX_VECCHIO: join(d, 'lanciato.log'),
				REASONANCE_E2E_CODEX_VERO: vero,
				PATH: `${d}:${process.env.PATH}`
			};
		}
	},
	{
		nome: "un'AI troppo vecchia (un opencode finto alla 1.0.3, primo nel PATH)",
		specs: ['versione-minima'],
		env: () => {
			const d = casa('vecchia');
			writeFileSync(
				join(d, 'opencode'),
				'#!/bin/sh\nif [ "$1" = "--version" ]; then echo 1.0.3; exit 0; fi\n' +
					'echo "$*" >> "$(dirname "$0")/lanciato.log"; exit 1\n'
			);
			chmodSync(join(d, 'opencode'), 0o755);
			return {
				REASONANCE_E2E_HOME: casa('casa'),
				REASONANCE_E2E_ISTRUZIONI: '1',
				REASONANCE_E2E_VECCHIA: join(d, 'lanciato.log'),
				PATH: `${d}:${process.env.PATH}`
			};
		}
	},
	{
		nome: "quanto resta dell'abbonamento (#354): Claude con un abbonamento finto e Codex, che mandano i limiti dal finto modello",
		specs: ['quanto-resta'],
		env: () => {
			const cartella = casa('limiti');
			return {
				REASONANCE_E2E_HOME: casa('casa'),
				REASONANCE_E2E_ISTRUZIONI: '1',
				REASONANCE_E2E_ABBONAMENTO: '1',
				// il file dei limiti che il finto modello rilegge a ogni richiesta: la prova lo riscrive fra un messaggio e l'altro
				FINTO_LIMITI: join(cartella, 'limiti.json')
			};
		}
	},
	{
		nome: 'una cartella da fuori: `reasonance <cartella>` e la seconda chiamata (#404, D-Bus privato)',
		specs: ['da-fuori'],
		// l'istanza unica passa da D-Bus: un bus di sessione privato, così la prova non parla con un'app aperta da altri
		prima: ['dbus-run-session', '--'],
		env: () => {
			const radice = casa('da-fuori');
			for (const c of ['negozio-da-fuori', 'blog-da-fuori']) mkdirSync(join(radice, c));
			return {
				REASONANCE_E2E_HOME: casa('casa'),
				REASONANCE_E2E_ISTRUZIONI: '1',
				REASONANCE_E2E_DA_FUORI: radice,
				REASONANCE_E2E_ARGOMENTI: JSON.stringify([join(radice, 'negozio-da-fuori')])
			};
		}
	},
	{
		nome: 'la giornata tipo: l’app aperta dal terminale dentro un progetto vero, con Claude vera (#426, D-Bus privato)',
		specs: ['giornata-tipo'],
		prima: ['dbus-run-session', '--'],
		env: () => giornataDalTerminale()
	},
	{
		nome: 'la giornata tipo, i gesti sbagliati: mentre l’AI lavora, l’app chiusa a metà, il sito spento, due avvii, la cartella spostata (#426, D-Bus privato)',
		specs: ['giornata-tipo-gesti'],
		prima: ['dbus-run-session', '--'],
		env: () => giornataDalTerminale()
	},
	{
		nome: 'la giornata tipo con un progetto npm: «Avvia il progetto», il doppio clic, il server spento quando si chiude (#426, D-Bus privato)',
		specs: ['giornata-tipo-progetto-npm'],
		prima: ['dbus-run-session', '--'],
		env: () => giornataDalTerminale('bottega-npm')
	},
	{
		nome: 'la giornata tipo in una cartella vuota: la prima domanda, la pagina che l’agente scrive e che compare da sola (#426, D-Bus privato)',
		specs: ['giornata-tipo-cartella-vuota'],
		prima: ['dbus-run-session', '--'],
		env: () => giornataDalTerminale('orto')
	},
	{
		nome: 'la giornata tipo in una cartella di documenti: Word, PDF, fogli; l’agente scrive un foglio e lo si apre dalla risposta (#426, D-Bus privato)',
		specs: ['giornata-tipo-documenti'],
		prima: ['dbus-run-session', '--'],
		env: async () => {
			const env = giornataDalTerminale('pratiche-di-casa');
			await documentiDiCasa(env.REASONANCE_E2E_GIORNATA);
			return env;
		}
	},
	{
		nome: 'la giornata tipo con due progetti: `reasonance .` nel secondo da un altro terminale, il ritorno al primo, il lavoro in corso (#426, D-Bus privato)',
		specs: ['giornata-tipo-due-progetti'],
		prima: ['dbus-run-session', '--'],
		env: () => {
			const env = giornataDalTerminale('sito-statico');
			const altro = giornataDalTerminale('bottega-npm');
			return {
				...env,
				REASONANCE_E2E_ALTRO_PROGETTO: altro.REASONANCE_E2E_GIORNATA,
				REASONANCE_E2E_BINARIO_ALTRO: altro.REASONANCE_E2E_BINARIO
			};
		}
	},
	{
		nome: 'la giornata tipo dal menu: l’app aperta senza cartella, il progetto nasce dalla prima domanda (#426, D-Bus privato)',
		specs: ['giornata-tipo-dal-menu'],
		prima: ['dbus-run-session', '--'],
		env: () => {
			// dal menu del computer l'app parte nella casa della persona e senza argomenti: un lanciatore che entra nella casa
			const home = casa('casa-menu');
			const d = casa('apri-menu');
			writeFileSync(join(d, 'xdg-open'), '#!/bin/sh\necho "$*" >> "$(dirname "$0")/aperti.log"\n');
			chmodSync(join(d, 'xdg-open'), 0o755);
			const binario = resolve(DESKTOP, 'src-tauri/target/debug/reasonance');
			const lanciatore = join(d, 'reasonance');
			writeFileSync(lanciatore, `#!/bin/sh\ncd '${home}' || exit 1\nexec '${binario}' "$@"\n`);
			chmodSync(lanciatore, 0o755);
			// una cartella da scegliere con «Apri una cartella» nella casa (#426): un sito statico, copia fresca
			const daAprire = join(casa('da-aprire'), 'sito-statico');
			cpSync(join(import.meta.dirname, 'progetti', 'sito-statico'), daAprire, { recursive: true });
			return {
				REASONANCE_E2E_HOME: home,
				REASONANCE_E2E_ISTRUZIONI: '1',
				REASONANCE_E2E_GIORNATA_CASA: home,
				REASONANCE_E2E_CARTELLA_DA_APRIRE: daAprire,
				REASONANCE_E2E_BINARIO: lanciatore,
				REASONANCE_E2E_ARGOMENTI: JSON.stringify([]),
				REASONANCE_E2E_APRI: join(d, 'aperti.log'),
				PATH: `${d}:${process.env.PATH}`
			};
		}
	}
];

if (process.platform !== 'linux') {
	console.log(
		'Le prove senza account dell’app vera girano su Linux: qui non si fanno (e lo si dice).'
	);
	process.exit(2);
}

// un solo giro dell'app vera alla volta su questo computer (#405): il secondo aspetta, dicendolo, e riparte da capo col turno in mano
const uscitaDelTurno = nelMioTurno();
if (uscitaDelTurno !== null) process.exit(uscitaDelTurno);

const iSolo = process.argv.indexOf('--solo');
const solo = iSolo > 0 ? new Set((process.argv[iSolo + 1] ?? '').split(',').filter(Boolean)) : null;
if (iSolo > 0 && solo.size === 0) {
	console.log(
		'--solo vuole i nomi di cosa girare, separati da virgole (per esempio `--solo accesso-perso,atspi`)'
	);
	process.exit(2);
}
const nomi = new Set([
	...GRUPPI.flatMap((g) => g.specs),
	'atspi',
	'notifiche',
	'dialoghi',
	'microfono'
]);
for (const n of solo ?? []) {
	if (!nomi.has(n)) {
		console.log(`--solo: «${n}» non c'è. Ci sono: ${[...nomi].join(', ')}`);
		process.exit(2);
	}
}
/** Gira questo passo? Sempre, salvo `--solo` che non lo nomina. */
const gira = (nome) => !solo || solo.has(nome);

let rossi = 0;
/** Le prove saltate perché manca una CLI, di tutti i gruppi. */
const saltatePerCli = [];
/** Le prove saltate perché la CLI c'è ma rifiuta il login finto della casa di prova (Claude Code 2.1.357, archivio#438). */
const saltatePerLoginFinto = [];
for (const g of GRUPPI) {
	const quali = g.specs.filter(gira);
	if (quali.length === 0) continue;
	const env = { ...process.env, ...(await g.env()) };
	const specs = quali.flatMap((s) => ['--spec', `e2e-tauri/specs/${s}.e2e.js`]);
	console.log(`\n▶ ${g.nome}`);
	const comando = [
		...(g.prima ?? []),
		'pnpm',
		'exec',
		'wdio',
		'run',
		'e2e-tauri/wdio.conf.js',
		...specs
	];
	const r = spawnSync(comando[0], comando.slice(1), {
		cwd: DESKTOP,
		env,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	});
	const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
	process.stdout.write(out);
	// lo spec reporter scrive «- titolo» per ogni prova saltata: qui una prova saltata non è verde, a meno che
	// - la prova dica che manca una CLI (`SALTATA (CLI non installata: …)`, aiuti.js: un pezzo dell'ambiente, non un rosso: lo si
	//   elenca in chiaro in fondo e lo rimette `tools/cli-per-le-prove.sh`), oppure
	// - la prova dica che la CLI rifiuta il login finto (`SALTATA (la CLI rifiuta il login finto: …)`: Claude Code 2.1.357 non si lascia più
	//   recitare con le credenziali claude.ai finte; archivio#438): saltata in chiaro, né verde né rossa, oppure
	// - il titolo nomini la issue della funzione che manca (allora è un «da fare» scritto, e lo si stampa)
	const { perCli, perLoginFinto, daFare, senzaMotivo } = classificaSaltate(out);
	for (const t of daFare) console.log(`  ⏸️  da fare, con la sua issue: ${t}`);
	for (const p of perCli)
		console.log(`  ↷ saltata: CLI non installata (${p.programma}): ${p.titolo}`);
	for (const p of perLoginFinto)
		console.log(`  ↷ saltata: la CLI rifiuta il login finto (${p.programma}): ${p.titolo}`);
	saltatePerCli.push(...perCli);
	saltatePerLoginFinto.push(...perLoginFinto);
	if (r.status !== 0 || senzaMotivo.length > 0) {
		rossi++;
		console.log(`  ❌ ${r.status !== 0 ? `rosso (uscita ${r.status})` : ''}`);
		for (const t of senzaMotivo) console.log(`  ❌ saltata senza motivo: ${t}`);
	} else console.log('  ✅ verde');
	// l'app e la CLI che ha acceso possono scrivere ancora nella casa mentre si toglie («ENOTEMPTY», visto il 25/12/2026 alla fine dell'ultimo gruppo: il giro intero moriva senza il suo
	// verdetto): si riprova qualche volta, e se non va la casa resta in /tmp e il verdetto si dà lo stesso
	const toglie = (cartella) => {
		try {
			rmSync(cartella, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
		} catch (e) {
			console.log(
				`  ⚠️  la cartella di prova ${cartella} non si è potuta togliere (${e.code ?? e})`
			);
		}
	};
	toglie(env.REASONANCE_E2E_HOME);
	if (env.REASONANCE_E2E_DA_FUORI) toglie(env.REASONANCE_E2E_DA_FUORI);
}

let atspiNonGira = '';
// il lettore di schermo: lo script fa da sé la sessione D-Bus, la casa e l'ascoltatore AT-SPI
if (gira('atspi')) {
	console.log('\n▶ il lettore di schermo (AT-SPI, #379)');
	const atspi = spawnSync('bash', [join(DESKTOP, 'e2e-tauri/ascolto-atspi/ascolta.sh')], {
		cwd: DESKTOP,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	});
	process.stdout.write(`${atspi.stdout ?? ''}${atspi.stderr ?? ''}`);
	// uscita 3 = manca un pezzo (pyatspi per il Python di sistema: `ascolta.sh` lo controlla prima di cominciare, #405): non gira qui e lo dice
	if (atspi.status === 3) {
		atspiNonGira =
			'\nNon gira qui, per un pezzo che manca: il lettore di schermo di prova, senza pyatspi (vedi sopra).';
		console.log('  ↷ non gira qui');
	} else if (atspi.status !== 0) {
		rossi++;
		console.log(`  ❌ rosso (uscita ${atspi.status})`);
	} else console.log('  ✅ verde');
}

let nonGirano = '';
let dialoghiNonGirano = '';
// le notifiche del sistema (#355): display virtuale, D-Bus privato e dunst come demone, tutto da sé. Uscita 3 = manca un pezzo
// (dunst, xdotool, il binario…): non è verde e non è rosso, lo si dice e basta
if (gira('notifiche')) {
	console.log('\n▶ le notifiche del sistema, con un demone vero (dunst, #355)');
	const notifiche = spawnSync('bash', [join(DESKTOP, 'e2e-tauri/notifiche-vere.sh')], {
		cwd: DESKTOP,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	});
	process.stdout.write(`${notifiche.stdout ?? ''}${notifiche.stderr ?? ''}`);
	if (notifiche.status === 3) {
		nonGirano =
			'\nNon girano qui, per un pezzo che manca: le notifiche del sistema con dunst (vedi sopra).';
		console.log('  ↷ non gira qui');
	} else if (notifiche.status !== 0) {
		rossi++;
		console.log(`  ❌ rosso (uscita ${notifiche.status})`);
	} else console.log('  ✅ verde');
}

// il selettore di cartelle del sistema (#349), il pacchetto voce (uno solo, #352: modelli «installati per finta» nella casa di prova, niente
// scaricamenti pesanti) e l'annullamento del suo scaricamento (#389): display virtuale e D-Bus suoi, come le anteprime
// (`anteprime-vere.sh`); lo scaricamento vero vuole la rete (senza, quelle prove si saltano e lo dicono). Uscita 3 = manca un pezzo
if (gira('dialoghi')) {
	console.log(
		'\n▶ il selettore di cartelle, il pacchetto voce e il suo annullamento, sull’app vera (#349, #352, #389)'
	);
	const dialoghi = spawnSync('bash', [join(DESKTOP, 'e2e-tauri/anteprime-vere.sh')], {
		cwd: DESKTOP,
		env: { ...process.env, REASONANCE_E2E_SPECS: 'selettore-cartella scaricamento-voce voice' },
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	});
	const outDialoghi = `${dialoghi.stdout ?? ''}${dialoghi.stderr ?? ''}`;
	process.stdout.write(outDialoghi);
	for (const m of outDialoghi.matchAll(/^\[[^\]]+\]\s+- (.+)$/gm))
		console.log(`  ⏸️  da fare, con la sua issue: ${m[1].trim()}`);
	if (dialoghi.status === 3) {
		dialoghiNonGirano =
			'\nNon girano qui, per un pezzo che manca: il selettore di cartelle e il pacchetto voce (vedi sopra).';
		console.log('  ↷ non gira qui');
	} else if (dialoghi.status !== 0) {
		rossi++;
		console.log(`  ❌ rosso (uscita ${dialoghi.status})`);
	} else console.log('  ✅ verde');
}

// la voce dal microfono (#385): un microfono VIRTUALE che suona frasi registrate dentro l'app vera, con un server audio privato (PipeWire +
// WirePlumber) e il server audio del computer nascosto al processo. La dettatura (anche lunga e nel rumore, col taglio ai silenzi) e la
// Conversazione (il turno che si chiude da solo) dall'audio alla chat. Come le notifiche: display, D-Bus e casa suoi, e uscita 3 = manca un
// pezzo (il server audio, il modello Parakeet, il parlato di FLEURS, uno spazio dei nomi senza root): non gira qui, e dice perché.
// Il microfono fisico di una persona resta a lei (#385). Una prova saltata, qui, è rossa: lo script controlla i pezzi prima.
// Due giri: il server audio com'è su un computer (l'app arriva per ALSA), e com'è nel contenitore di vibedrive (#427: solo per il
// protocollo di Pulse, ALSA su «null»; `REASONANCE_AUDIO_COME_VIBEDRIVE=1`).
let microfonoNonGira = '';
const giriMicrofono = [
	[
		'',
		'la voce dal microfono (virtuale): la dettatura e la Conversazione dall’audio alla chat, e la lettura, sull’app vera (#385)'
	],
	['1', 'la stessa voce col server audio come in vibedrive: solo Pulse, ALSA su «null» (#427)']
];
for (const [comeVibedrive, titolo] of gira('microfono') ? giriMicrofono : []) {
	if (microfonoNonGira) break;
	console.log(`\n▶ ${titolo}`);
	const mic = spawnSync('bash', [join(DESKTOP, 'e2e-tauri/microfono-virtuale.sh')], {
		cwd: DESKTOP,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024,
		env: { ...process.env, REASONANCE_AUDIO_COME_VIBEDRIVE: comeVibedrive }
	});
	const outMic = `${mic.stdout ?? ''}${mic.stderr ?? ''}`;
	process.stdout.write(outMic);
	if (mic.status === 3) {
		const perche = [...outMic.matchAll(/^↷ (.+)$/gm)]
			.map((m) => m[1].replace(/^il microfono virtuale non gira qui, perché /, ''))
			.join('; ');
		microfonoNonGira = `\nNon gira qui, per un pezzo che manca: la voce dal microfono virtuale (${perche || 'vedi sopra'}).`;
		console.log('  ↷ non gira qui');
	} else if (mic.status !== 0) {
		rossi++;
		console.log(`  ❌ rosso (uscita ${mic.status})`);
	} else console.log('  ✅ verde');
}

console.log(
	'\nNon girano qui, perché usano un account vero: la prova di Codex in modelli-cli (ChatGPT), pilot-vision, cambio-modello, cli-lasciate e guard (Claude vero, REASONANCE_E2E_AGENT=1) account-veri (due account Claude veri) e quanto-resta-vere (Claude, Codex e Lumo veri, un messaggio per AI), entrambe con REASONANCE_E2E_ACCOUNT_VERI=1.'
);
if (nonGirano) console.log(nonGirano);
if (dialoghiNonGirano) console.log(dialoghiNonGirano);
if (atspiNonGira) console.log(atspiNonGira);
if (microfonoNonGira) console.log(microfonoNonGira);
if (saltatePerCli.length)
	console.log(
		`\nNon girano qui, perché manca una CLI (${cliMancanti(saltatePerCli).join(', ')}): ${saltatePerCli.length} prove saltate in chiaro, né verdi né rosse. \`tools/cli-per-le-prove.sh\` le rimette nella casa, senza sudo e senza account.`
	);
if (saltatePerLoginFinto.length)
	console.log(
		`\nNon girano qui, perché la CLI rifiuta il login finto (${[...new Set(saltatePerLoginFinto.map((p) => p.programma))].join(', ')}): ${saltatePerLoginFinto.length} prove saltate in chiaro, né verdi né rosse. Le prove con Claude vero (quanto-resta-vere) le sostituiscono per ciò che leggono (archivio#438).`
	);
console.log(
	rossi
		? `\n❌ ${rossi} gruppi rossi o con prove saltate`
		: saltatePerLoginFinto.length
			? `\n✅ nessun rosso, ma ${saltatePerLoginFinto.length} prove non hanno girato perché la CLI rifiuta il login finto (vedi sopra)`
			: saltatePerCli.length
				? `\n✅ nessun rosso, ma ${saltatePerCli.length} prove non hanno girato perché manca una CLI (vedi sopra)`
				: microfonoNonGira
					? '\n✅ nessun rosso, ma la voce dal microfono virtuale non ha girato: manca un pezzo (vedi sopra)'
					: '\n✅ tutte le prove senza account verdi'
);
process.exit(rossi ? 1 : 0);
