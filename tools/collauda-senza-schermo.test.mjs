import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `tools/collauda-senza-schermo.sh` deve fare due cose che nessun altro controlla: non toccare lo schermo di chi lavora (le
 * finestre dell'app vera si aprono sul display che trovano) e non dare ai processi i privilegi dello spazio dei nomi
 * (`ripristino::tests::mai_a_meta` rende una cartella non scrivibile: con i privilegi la scrittura riesce e il test cade, un rosso che non è
 * del prodotto; è successo il 03/12/2026 nel primo `pnpm collauda` su main). Qui lo script lancia un comando che racconta
 * com'è l'ambiente, e la prova lo legge. Dove mancano le librerie della casa o `xvfb`, lo script esce con 3 e la prova si salta, dicendolo.
 */
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'collauda-senza-schermo.sh');

/**
 * Fuori dallo script, la prova lo lancia. Dentro (`pnpm collauda` lanciato da `collauda-senza-schermo.sh`, `REASONANCE_COLLAUDA_DENTRO=1`)
 * un secondo spazio dei nomi non si monta, e non serve: il comando di questo processo è già quello che lo script ha lanciato, e si legge
 * com'è l'ambiente che ha ricevuto (03/12/2026: dentro il giro intero la prova cadeva con «wrong fs type … overlay», uscita 32).
 */
const dentro = process.env.REASONANCE_COLLAUDA_DENTRO === '1';

function nelContenitore(comando) {
	if (dentro) return spawnSync('bash', ['-c', comando], { encoding: 'utf8', timeout: 60_000 });
	return spawnSync(SCRIPT, ['bash', '-c', comando], {
		encoding: 'utf8',
		env: { ...process.env, DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-1' }, // lo schermo «di chi lavora»
		timeout: 60_000
	});
}

const racconto =
	'echo "display=$DISPLAY"; echo "wayland=$WAYLAND_DISPLAY"; grep ^CapEff /proc/self/status; id -u';
const prova =
	process.platform === 'linux' ? nelContenitore(racconto) : { status: 3, stderr: 'solo Linux' };
const salta =
	prova.status === 3 ? `non gira qui: ${String(prova.stderr).trim().split('\n')[0]}` : false;

test('il comando gira su un display virtuale, mai su quello di chi lavora', { skip: salta }, () => {
	assert.equal(prova.status, 0, prova.stderr);
	const display = /^display=(.*)$/m.exec(prova.stdout)?.[1];
	assert.ok(display, 'nessun display');
	assert.notEqual(display, ':0', 'è lo schermo di chi lavora');
	assert.equal(
		/^wayland=(.*)$/m.exec(prova.stdout)?.[1],
		'',
		'Wayland di chi lavora è ancora visibile'
	);
});

test(
	'i privilegi dello spazio dei nomi non arrivano al comando (le cartelle non scrivibili lo restano)',
	{ skip: salta },
	() => {
		const capEff = /^CapEff:\s*([0-9a-f]+)$/m.exec(prova.stdout)?.[1];
		assert.ok(capEff, prova.stdout);
		assert.match(capEff, /^0+$/, `privilegi rimasti: ${capEff}`);
		assert.notEqual(
			/^(\d+)$/m.exec(prova.stdout.split('\n').slice(-3).join('\n'))?.[1],
			'0',
			'è root'
		);
	}
);

/**
 * Il server audio di chi lavora (altoparlanti, microfoni) non si raggiunge dal giro (#385). Il contenitore ne condivide uno con chi lo
 * usa, e `PULSE_SERVER` nell'ambiente porta ogni client libpulse (WebKit suona i suoni di stato con GStreamer) fin lì. Qui un finto server
 * audio — due socket veri in una finta cartella di esecuzione, con `PULSE_SERVER` che punta al secondo — e il comando che gira nello
 * script prova a connettersi: deve essere rifiutato, e `PULSE_SERVER` non deve più esserci. Fuori dallo script lo stesso comando si
 * connette (la prova del controllo: senza la copertura, questo test cade).
 */
test(
	'il server audio di chi lavora è nascosto al giro: né PipeWire né pulse si raggiungono, e PULSE_SERVER non c’è più',
	{ skip: salta || (dentro && 'dentro lo script non si rientra: vale la prova fatta da fuori') },
	async () => {
		const { createServer, connect } = await import('node:net');
		const { mkdtempSync, mkdirSync } = await import('node:fs');
		const { tmpdir } = await import('node:os');
		const radice = mkdtempSync(join(tmpdir(), 'reasonance-audio-finto-'));
		mkdirSync(join(radice, 'pulse'));
		const socket = [join(radice, 'pipewire-0'), join(radice, 'pulse', 'native')];
		const aperti = await Promise.all(
			socket.map(
				(percorso) =>
					new Promise((ok) => {
						const s = createServer((c) => (c.on('error', () => {}), c.end('ciao')));
						s.listen(percorso, () => ok(s));
					})
			)
		);
		const connessione = `
			const { connect } = require('node:net');
			const prova = (p) => new Promise((ok) => { const c = connect(p); c.once('connect', () => (c.destroy(), ok('connesso'))); c.once('error', (e) => ok(e.code)); });
			Promise.all([prova('${socket[0]}'), prova('${socket[1]}')]).then((r) => console.log('esiti=' + JSON.stringify(r) + ' pulse=' + (process.env.PULSE_SERVER ?? 'assente')));`;
		const ambiente = {
			...process.env,
			XDG_RUNTIME_DIR: radice,
			PULSE_SERVER: `unix:${socket[1]}`,
			DISPLAY: ':0'
		};
		try {
			const dentroLoScript = spawnSync(SCRIPT, [process.execPath, '-e', connessione], {
				encoding: 'utf8',
				env: ambiente,
				timeout: 60_000
			});
			assert.equal(dentroLoScript.status, 0, dentroLoScript.stderr);
			assert.match(dentroLoScript.stdout, /esiti=\["ECONNREFUSED","ENOENT"\] pulse=assente/);
			// fuori dallo script (la prova del controllo) il finto server risponde: i socket sono veri, e la copertura è dello spazio dei nomi
			const fuori = await new Promise((ok) => {
				const c = connect(socket[0]);
				c.once('connect', () => (c.destroy(), ok('connesso')));
				c.once('error', (e) => ok(e.code));
			});
			assert.equal(fuori, 'connesso');
		} finally {
			for (const s of aperti) s.close();
		}
	}
);
