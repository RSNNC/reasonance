import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `tools/schermo-libero.sh` deve dare a ogni giro uno schermo virtuale che nessun altro giro ha (#409). Il difetto che
 * ripara: due `xvfb-run -a` lanciati nello stesso secondo scelgono lo stesso `:99` (il lock lo scrive Xvfb dopo, e
 * nessuno lo vede ancora), il secondo Xvfb non parte, e il giro che arriva dopo perde lo schermo quando il primo finisce.
 *
 * Qui sei lanciatori partono nello stesso istante e ognuno dice quale schermo ha e se il suo socket c'è. Con il lanciatore
 * giusto i sei schermi sono diversi, lontani dallo schermo di chi lavora (`:0`, `:1`) e dal `:99` di serie. La stessa prova
 * contro un lanciatore vecchio (`REASONANCE_SCHERMO_LIBERO=<script con xvfb-run -a>`) cade: è come si è visto che la prova
 * guarda il difetto vero e non passa a vuoto. Dove manca `xvfb-run` la prova si salta e lo dice.
 */
const QUI = dirname(fileURLToPath(import.meta.url));
const AIUTO = process.env.REASONANCE_SCHERMO_LIBERO || join(QUI, 'schermo-libero.sh');
const SEGNI = '/tmp/reasonance-schermi';

const manca =
	process.platform !== 'linux'
		? 'solo Linux'
		: spawnSync('sh', ['-c', 'command -v xvfb-run']).status !== 0
			? 'manca xvfb-run'
			: false;

const racconto = (secondi) =>
	`echo "schermo=$DISPLAY"; grep -qE " @?/tmp/\\.X11-unix/X\${DISPLAY#:}\\$" /proc/net/unix && echo socket=si || echo socket=no; sleep ${secondi}`;

/** Lancia il lanciatore con un comando che racconta il suo schermo; dà indietro la promessa dell'uscita e del racconto. */
function lancia(secondi) {
	const figlio = spawn(AIUTO, ['--', 'bash', '-c', racconto(secondi)], {
		env: { ...process.env, DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-1' } // lo schermo «di chi lavora»
	});
	let out = '';
	let err = '';
	figlio.stdout.on('data', (d) => (out += d));
	figlio.stderr.on('data', (d) => (err += d));
	const finito = new Promise((risolvi) =>
		figlio.on('close', (uscita) => risolvi({ uscita, out, err }))
	);
	return { figlio, finito, racconto: () => ({ out, err }) };
}

test(
	'sei giri lanciati nello stesso istante hanno sei schermi diversi, ognuno vivo',
	{ skip: manca, timeout: 90_000 },
	async () => {
		const giri = await Promise.all(Array.from({ length: 6 }, () => lancia(3).finito));
		const schermi = giri.map((g) => /^schermo=(.*)$/m.exec(g.out)?.[1]);
		const dove = JSON.stringify(
			giri.map((g) => [g.uscita, g.out.trim().replace(/\n/g, ' '), g.err.trim().slice(-120)])
		);
		assert.ok(
			schermi.every((s) => s && s !== ':0'),
			`un giro è sullo schermo di chi lavora o senza schermo: ${dove}`
		);
		assert.equal(
			new Set(schermi).size,
			schermi.length,
			`schermi uguali: ${schermi.join(' ')} — ${dove}`
		);
		for (const s of schermi) {
			assert.ok(![':0', ':1', ':99'].includes(s), `schermo da non prendere: ${s}`);
		}
		for (const g of giri) {
			assert.match(
				g.out,
				/^socket=si$/m,
				`lo schermo non c'era quando il comando è partito: ${dove}`
			);
			assert.equal(g.uscita, 0, g.err);
		}
	}
);

test(
	'il numero preso resta preso finché il giro vive, e si libera quando finisce',
	{
		skip: manca || (AIUTO === join(QUI, 'schermo-libero.sh') ? false : 'solo il lanciatore vero'),
		timeout: 60_000
	},
	async () => {
		const giro = lancia(4);
		// aspetta che dica il suo schermo
		let numero;
		for (let i = 0; i < 300 && !numero; i++) {
			numero = /^schermo=:(\d+)$/m.exec(giro.racconto().out)?.[1];
			if (!numero) await new Promise((r) => setTimeout(r, 100));
		}
		assert.ok(numero, `il giro non ha detto il suo schermo: ${JSON.stringify(giro.racconto())}`);
		const segno = join(SEGNI, `${numero}.lock`);
		const preso = () => spawnSync('flock', ['-n', segno, 'true']).status !== 0;
		assert.ok(preso(), `il segno ${segno} non è preso mentre il giro vive`);
		await giro.finito;
		assert.ok(!preso(), `il segno ${segno} è rimasto preso dopo la fine del giro`);
	}
);
