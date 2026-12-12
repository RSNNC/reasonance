import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `tools/sotto-carico.sh` accende cicli occupati per provare una prova a macchina carica (#409). Deve fare due cose, e le deve
 * fare senza `kill`: dare indietro l'uscita del comando, e non lasciare nessun ciclo acceso quando il comando finisce (il
 * segno che li tiene accesi si toglie, e non si aspetta il `timeout` che li fermerebbe comunque). Il comando di prova dice
 * quanti cicli vede accesi mentre gira. Il segno sta in una cartella di questa prova (`TMPDIR`): si contano solo i suoi
 * cicli, e un altro giro sotto carico sulla stessa macchina non falsa il conto.
 */
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'sotto-carico.sh');
const skip = process.platform !== 'linux' && 'solo Linux';
/** Il comando shell che conta i cicli accesi col segno in `dir`. */
const conta = (dir) => `ps -eo args | grep "[w]hile" | grep -cF "${dir}"`;
const accesi = (dir) =>
	Number(spawnSync('bash', ['-c', `${conta(dir)} || true`], { encoding: 'utf8' }).stdout);
const lancia = (dir, args) =>
	spawnSync(SCRIPT, args, {
		encoding: 'utf8',
		timeout: 30_000,
		env: { ...process.env, TMPDIR: dir }
	});

test(
	'esce con l’uscita del comando e, a comando finito, non resta nessun ciclo acceso',
	{ skip },
	() => {
		const dir = mkdtempSync(join(tmpdir(), 'prova-sotto-carico-'));
		const r = lancia(dir, [
			'-n',
			'3',
			'-s',
			'60',
			'--',
			'bash',
			'-c',
			`sleep 0.5; ${conta(dir)}; exit 7`
		]);
		assert.equal(r.status, 7, r.stderr);
		assert.match(r.stderr, /sotto-carico: 3 cicli occupati/);
		assert.ok(Number(r.stdout.trim()) >= 3, `durante il comando i cicli non c'erano: ${r.stdout}`);
		assert.equal(accesi(dir), 0, 'cicli rimasti accesi dopo la fine del comando');
	}
);

test(
	'a comando finito i cicli si fermano subito, senza aspettare il tempo massimo',
	{ skip },
	() => {
		const dir = mkdtempSync(join(tmpdir(), 'prova-sotto-carico-'));
		// il comando esce subito: i cicli, col segno tolto, devono sparire subito e non aspettare il minuto del timeout
		const t0 = Date.now();
		const r = lancia(dir, ['-n', '2', '-s', '60', '--', 'true']);
		assert.equal(r.status, 0, r.stderr);
		assert.ok(Date.now() - t0 < 10_000, 'ha aspettato il timeout invece di fermare i cicli');
		assert.equal(accesi(dir), 0);
	}
);
