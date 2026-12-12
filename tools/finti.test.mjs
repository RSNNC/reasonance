// I finti server delle prove dell'app vera (`apps/desktop/e2e-tauri/finti.mjs`, `finto-vita.mjs`): #380. Il ripristino si
// scontrava con la porta 18767 perché i finti si accendevano con un `spawn` e un'attesa a occhio e si spegnevano con un
// `kill()` senza aspettare; qui si prova, senza l'app e senza account, ciò che ora è garantito.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { avviaFinto, portaOccupata } from '../apps/desktop/e2e-tauri/finti.mjs';

const RADICE = resolve(import.meta.dirname, '..');
const FINTO = join(RADICE, 'apps/desktop/e2e-tauri/finto-modello.mjs');

/** Una porta libera di adesso. */
const libera = () =>
	new Promise((ok) => {
		const s = createServer().listen(0, '127.0.0.1', () => {
			const p = s.address().port;
			s.close(() => ok(p));
		});
	});

const esiste = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};
const aspetta = async (cond, ms) => {
	const fine = Date.now() + ms;
	while (Date.now() < fine) {
		if (await cond()) return true;
		await new Promise((r) => setTimeout(r, 50));
	}
	return cond();
};

test('si accende a porta libera, risponde, registra le richieste dove gli si dice, e si spegne aspettando la porta', async () => {
	const porta = await libera();
	const corpi = mkdtempSync(join(tmpdir(), 'finti-corpi-'));
	const finto = await avviaFinto('modello', { porta, corpi });
	assert.equal(await portaOccupata(porta), true, 'pronto vuol dire che la porta risponde');
	const r = await fetch(`http://127.0.0.1:${porta}/v1/messages`, {
		method: 'POST',
		body: JSON.stringify({ model: 'finto', messages: [] })
	});
	assert.equal(r.status, 200);
	await r.text();
	assert.equal(
		readdirSync(corpi).length,
		1,
		'la richiesta è registrata nella cartella della prova'
	);
	assert.match(readFileSync(join(corpi, readdirSync(corpi)[0]), 'utf8'), /finto/);
	await finto.ferma();
	assert.equal(await portaOccupata(porta), false, 'fermato vuol dire che la porta è libera');
	assert.equal(esiste(finto.pid), false);
});

test('spegni e riaccendi subito, più volte di fila: la porta non è mai ancora occupata (il caso del ripristino)', async () => {
	const porta = await libera();
	for (let i = 0; i < 4; i++) {
		const finto = await avviaFinto('modello', {
			porta,
			corpi: mkdtempSync(join(tmpdir(), 'finti-'))
		});
		assert.equal(await portaOccupata(porta), true, `giro ${i + 1}: il finto risponde`);
		await finto.ferma();
	}
});

test('la porta occupata da un altro si dice, invece di parlare con lui', async () => {
	const porta = await libera();
	const altro = createServer().listen(porta, '127.0.0.1');
	await new Promise((ok) => altro.once('listening', ok));
	try {
		await assert.rejects(
			avviaFinto('modello', { porta, attesaLibera: 300 }),
			/la porta \d+ è occupata da un altro programma/
		);
	} finally {
		await new Promise((ok) => altro.close(ok));
	}
});

test('un finto che trova la porta occupata lo dice ed esce con 3 (non muore in silenzio)', async () => {
	const porta = await libera();
	const altro = createServer().listen(porta, '127.0.0.1');
	await new Promise((ok) => altro.once('listening', ok));
	try {
		const f = spawn(process.execPath, [FINTO], {
			env: { ...process.env, FINTO_PORTA: String(porta) },
			stdio: ['ignore', 'ignore', 'pipe']
		});
		let errore = '';
		f.stderr.on('data', (d) => (errore += d));
		const [codice] = await new Promise((ok) => f.once('exit', (...a) => ok(a)));
		assert.equal(codice, 3);
		assert.match(errore, /la porta \d+ è già occupata/);
	} finally {
		await new Promise((ok) => altro.close(ok));
	}
});

test('se chi l’ha acceso sparisce (un giro interrotto), il finto se ne va da solo e libera la porta', async () => {
	const porta = await libera();
	// il «programma delle prove»: accende un finto, dice il suo pid, poi aspetta di essere ucciso senza spegnerlo
	const programma = spawn(
		process.execPath,
		[
			'--input-type=module',
			'-e',
			`import { avviaFinto } from ${JSON.stringify(join(RADICE, 'apps/desktop/e2e-tauri/finti.mjs'))};
			 const f = await avviaFinto('modello', { porta: ${porta} });
			 console.log('PID ' + f.pid);
			 setInterval(() => {}, 1000);`
		],
		{ stdio: ['ignore', 'pipe', 'inherit'] }
	);
	let pid = 0;
	await new Promise((ok, no) => {
		programma.stdout.on('data', (d) => {
			const m = /PID (\d+)/.exec(String(d));
			if (m) {
				pid = Number(m[1]);
				ok();
			}
		});
		programma.once('exit', () =>
			no(new Error('il programma delle prove è uscito prima di dire il pid'))
		);
	});
	assert.equal(esiste(pid), true);
	assert.equal(await portaOccupata(porta), true);
	programma.kill('SIGKILL');
	const andato = await aspetta(() => !esiste(pid), 6000);
	assert.equal(andato, true, 'il finto orfano non se n’è andato');
	assert.equal(await aspetta(async () => !(await portaOccupata(porta)), 3000), true);
});

test('nessuna prova accende un finto da sé: passano tutte da avviaFinto (la causa dei conflitti era lì)', () => {
	const specs = join(RADICE, 'apps/desktop/e2e-tauri/specs');
	const cattivi = [];
	for (const nome of readdirSync(specs).filter((n) => n.endsWith('.js'))) {
		const s = readFileSync(join(specs, nome), 'utf8');
		// un `spawn` che lancia un finto, o il `timeout` che lo lascia acceso fino a sé stesso
		if (
			/spawn\([\s\S]{0,240}?finto-(modello|gemini)\.mjs/.test(s) ||
			/'timeout',\s*\[[\s\S]{0,120}?finto-/.test(s)
		)
			cattivi.push(nome);
	}
	assert.deepEqual(cattivi, [], 'queste prove accendono un finto da sé');
});
