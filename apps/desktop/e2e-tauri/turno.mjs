import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Il processo che ha il turno lo segna ai figli: chi parte da lui non ne chiede un altro (altrimenti aspetterebbe sé stesso). */
export const IN_TURNO = 'REASONANCE_APP_VERA_IN_TURNO';
/** L'uscita di `flock -E` quando l'attesa è finita senza turno: un numero che nessuna prova usa. */
const SCADUTO = 75;

/** Il file del turno: uno per computer, `REASONANCE_APP_VERA_LOCK` per un altro (le prove di questo file lo cambiano). */
export const fileDelTurno = () =>
	process.env.REASONANCE_APP_VERA_LOCK || join(tmpdir(), 'reasonance-app-vera.lock');

/**
 * Un solo giro dell'app vera alla volta su questo computer (#405). Due giri insieme si pestano su cose che sono di tutta la macchina:
 * il login di Codex ascolta sulla porta 1455 e `codex login` ne cancella uno già in corso («Error logging in: Login cancelled», da
 * qualunque casa), i finti server hanno una porta sola (18766, 18767), tauri-driver ne ha una sua, e uno schermo virtuale preso due
 * volte si rompe («X connection … broken»). Il rosso che ne viene non è del prodotto e cambia da una volta all'altra: il 08/12 `collega`
 * «Codex … si aspetta il browser» cadeva nel giro intero e passava da sola (la pagina diceva «Non sono riuscito a collegare Codex»);
 * affiancando due giri di `collega` a posta, 4 volte su 6 uno dei due cadeva proprio lì.
 *
 * Il turno è un `flock` su un file: il sistema lo toglie quando il processo finisce, comunque finisca, e non resta mai un blocco vecchio.
 * Chi non ce l'ha aspetta (dicendolo) e poi riparte da capo sé stesso con il turno in mano.
 *
 * @returns {number | null} il codice d'uscita del giro fatto col turno, oppure `null` se questo processo il turno ce l'ha già (o `flock`
 *   non c'è e si parte senza, dicendolo): in tal caso il giro lo fa chi chiama.
 */
export function nelMioTurno({ attesaSecondi = 3600, log = console.log } = {}) {
	if (process.env[IN_TURNO] === '1') return null;
	const file = fileDelTurno();
	const prova = spawnSync('flock', ['-n', file, 'true'], { stdio: 'ignore' });
	if (prova.error) {
		log(
			`Manca flock: il giro parte senza turno, e se un altro giro dell'app vera è in corso sullo stesso computer i due si pestano.`
		);
		return null;
	}
	if (prova.status !== 0)
		log(
			`Un altro giro dell'app vera è in corso su questo computer: due insieme si pestano (il login di Codex sulla porta 1455, i finti server, lo schermo virtuale). Aspetto il mio turno, al più ${Math.round(attesaSecondi / 60)} minuti.`
		);
	const r = spawnSync(
		'flock',
		[
			'-E',
			String(SCADUTO),
			'-w',
			String(attesaSecondi),
			file,
			process.execPath,
			...process.argv.slice(1)
		],
		{ stdio: 'inherit', env: { ...process.env, [IN_TURNO]: '1' } }
	);
	if (r.status === SCADUTO) {
		log(
			`❌ Ho aspettato ${Math.round(attesaSecondi / 60)} minuti il turno e l'altro giro dell'app vera non è finito: non parto.`
		);
		return 1;
	}
	return r.status ?? 1;
}
