// Accendere e spegnere i finti server (`finto-modello.mjs`, `finto-gemini.mjs`) per le prove dell'app vera (#380).
//
// Ciascuna prova ne accendeva uno da sé con `spawn` e un'attesa a occhio di 800 ms, e lo spegneva con `kill()` senza
// aspettare che se ne andasse. La porta di un finto è una sola (`wdio.conf.js` la scrive nelle case di prova delle CLI), e
// da lì i tre modi in cui «ripristino» si scontrava con la 18767: (1) il finto della prova dopo partiva mentre quello di
// prima stava ancora spegnendosi, trovava la porta occupata e moriva in silenzio (`stdio: 'ignore'`), e la prova parlava
// con quello vecchio, che registrava in un'altra cartella; (2) `notifiche.e2e.js` lo accendeva con `timeout 280` e non lo
// spegneva mai, e restava lì fino a 280 secondi, nei giri in cui la prova dopo ne aveva bisogno; (3) un giro interrotto
// lasciava i suoi figli accesi. Qui: si parte solo a porta libera, si dice «pronto» quando la porta risponde (non dopo un
// tempo), si dice perché non è partito, si ferma aspettando che esca e che la porta si liberi, e se chi l'ha acceso sparisce
// il finto se ne va da solo (`FINTO_PADRE`, `finto-vita.mjs`).
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { resolve } from 'node:path';

const QUI = import.meta.dirname;
const FINTI = {
	modello: { file: 'finto-modello.mjs', porta: 18767 },
	gemini: { file: 'finto-gemini.mjs', porta: 18766 }
};

/** C'è qualcuno in ascolto su questa porta? */
export const portaOccupata = (porta, host = '127.0.0.1') =>
	new Promise((ok) => {
		const c = connect(porta, host);
		c.once('connect', () => (c.destroy(), ok(true)));
		c.once('error', () => ok(false));
	});

/** Aspetta che `condizione` sia vera, al massimo `ms`: vero se lo è diventata. */
async function aspetta(condizione, ms, passo = 50) {
	const fine = Date.now() + ms;
	while (Date.now() < fine) {
		if (await condizione()) return true;
		await new Promise((r) => setTimeout(r, passo));
	}
	return condizione();
}

/**
 * Accende un finto: `quale` è `'modello'` o `'gemini'`; `corpi` è la cartella dove registra le richieste; `porta` solo per
 * le prove dello strumento stesso. Torna quando la porta risponde, con `ferma()`. Se la porta è occupata aspetta
 * `attesaLibera` ms (un finto di prima che si sta spegnendo), poi dice chi manca invece di parlare con quello sbagliato.
 */
export async function avviaFinto(quale, { corpi, porta, attesaLibera = 5000 } = {}) {
	const def = FINTI[quale];
	if (!def) throw new Error(`finto sconosciuto: ${quale}`);
	const p = porta ?? def.porta;
	if (!(await aspetta(async () => !(await portaOccupata(p)), attesaLibera)))
		throw new Error(
			`la porta ${p} è occupata da un altro programma (un finto ${quale} di un giro appena finito?): ` +
				'con lui le richieste non si registrerebbero qui'
		);
	const env = { ...process.env, FINTO_PADRE: String(process.pid) };
	if (corpi) env.FINTO_CORPI = corpi;
	if (porta) env.FINTO_PORTA = String(porta);
	const figlio = spawn(process.execPath, [resolve(QUI, def.file)], {
		env,
		stdio: ['ignore', 'ignore', 'pipe']
	});
	let errore = '';
	figlio.stderr.on('data', (d) => (errore += d));
	let uscito = null;
	figlio.once('exit', (codice, segnale) => (uscito = { codice, segnale }));
	const pronto = await aspetta(async () => uscito !== null || (await portaOccupata(p)), 10_000);
	if (uscito || !pronto) {
		figlio.kill('SIGKILL');
		throw new Error(
			`il finto ${quale} non è partito (${uscito ? `è uscito con ${uscito.codice ?? uscito.segnale}` : 'la porta non si apre'})` +
				(errore.trim() ? `: ${errore.trim()}` : '')
		);
	}
	return { porta: p, pid: figlio.pid, ferma: () => fermaFinto(figlio, p) };
}

/** Spegne un finto: SIGTERM, aspetta che esca (dopo 3 s lo costringe) e che la porta si liberi. */
export async function fermaFinto(figlio, porta) {
	if (figlio.exitCode === null && figlio.signalCode === null) {
		const uscito = new Promise((ok) => figlio.once('exit', ok));
		figlio.kill('SIGTERM');
		const costringi = setTimeout(() => figlio.kill('SIGKILL'), 3000);
		await uscito;
		clearTimeout(costringi);
	}
	await aspetta(async () => !(await portaOccupata(porta)), 5000);
}
