// La prova del microfono virtuale (#385) senza l'app e senza il server audio: ciò che la regge. Il parlato e il rumore (`parlato.mjs`), la
// dettatura lunga fatta apposta perché un taglio fisso cada dentro una frase, il conteggio degli errori per frase, e soprattutto le due
// cose che non devono sbagliare mai: che il server audio del computer di chi lancia resti nascosto (`nascondi-audio.sh`), e che quando
// un pezzo manca la prova dica «non gira qui, perché manca …» invece di cadere o di fingersi verde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	RATE,
	RumoreDiVentola,
	aLivello,
	erroriPerFrase,
	fraseAlSecondo,
	leggiWav,
	montaDettatura,
	rms,
	rumore,
	scriviWav
} from '../apps/desktop/e2e-tauri/microfono-virtuale/parlato.mjs';

const QUI = join(import.meta.dirname, '../apps/desktop/e2e-tauri');
const MIC = join(QUI, 'microfono-virtuale');
const frasi = JSON.parse(readFileSync(join(MIC, 'frasi.json'), 'utf8'));
const tmp = () => mkdtempSync(join(tmpdir(), 'reasonance-mic-test-'));

test('un WAV scritto si rilegge uguale (PCM 16 bit), e un WAV float a più canali si legge come mono', () => {
	const d = tmp();
	const c = Float32Array.from(
		{ length: 1600 },
		(_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / RATE)
	);
	scriviWav(join(d, 'a.wav'), c);
	const w = leggiWav(join(d, 'a.wav'));
	assert.equal(w.rate, RATE);
	assert.equal(w.campioni.length, c.length);
	for (let i = 0; i < c.length; i += 97) assert.ok(Math.abs(w.campioni[i] - c[i]) < 1 / 16384);
	// un WAV float 32 stereo (come quelli di FLEURS, ma a due canali): la media dei canali
	const testa = Buffer.alloc(44);
	const dati = Buffer.alloc(8 * 2 * 4);
	for (let i = 0; i < 8; i++) {
		dati.writeFloatLE(0.5, i * 8);
		dati.writeFloatLE(-0.5 + (i % 2), i * 8 + 4);
	}
	testa.write('RIFF', 0, 'ascii');
	testa.writeUInt32LE(36 + dati.length, 4);
	testa.write('WAVEfmt ', 8, 'ascii');
	testa.writeUInt32LE(16, 16);
	testa.writeUInt16LE(3, 20);
	testa.writeUInt16LE(2, 22);
	testa.writeUInt32LE(16000, 24);
	testa.writeUInt32LE(16000 * 8, 28);
	testa.writeUInt16LE(8, 32);
	testa.writeUInt16LE(32, 34);
	testa.write('data', 36, 'ascii');
	testa.writeUInt32LE(dati.length, 40);
	writeFileSync(join(d, 'b.wav'), Buffer.concat([testa, dati]));
	const b = leggiWav(join(d, 'b.wav'));
	assert.equal(b.campioni.length, 8);
	assert.deepEqual([...b.campioni].slice(0, 2), [0, 0.5]);
});

test('il rumore ha il livello che si chiede, è lo stesso a ogni giro e prosegue senza salti da una chiamata all’altra', () => {
	for (const livello of [0.0005, 0.016, 0.05]) {
		const r = rms(rumore(RATE * 3, livello, 7));
		// il rumore rosa ha correlazioni lunghe: su tre secondi il livello misurato sta entro il 5 % di quello chiesto (0,4 dB)
		assert.ok(Math.abs(r - livello) / livello < 0.05, `livello ${livello}: ${r}`);
	}
	assert.deepEqual(rumore(2000, 0.02, 3), rumore(2000, 0.02, 3), 'stesso seme, stesso rumore');
	assert.notDeepEqual(rumore(2000, 0.02, 3), rumore(2000, 0.02, 4));
	const intero = new RumoreDiVentola({ rms: 0.02, seme: 9 }).riempi(1000);
	const g = new RumoreDiVentola({ rms: 0.02, seme: 9 });
	assert.deepEqual(Float32Array.from([...g.riempi(400), ...g.riempi(600)]), intero);
	assert.equal(rms(rumore(500, 0)), 0, 'livello zero: silenzio');
});

test('il parlato si porta al livello voluto', () => {
	const c = Float32Array.from({ length: 4000 }, (_, i) => Math.sin(i / 7) * 0.3);
	assert.ok(Math.abs(rms(aLivello(c, 0.05)) - 0.05) < 1e-4);
	assert.equal(rms(aLivello(new Float32Array(100), 0.05)), 0, 'il silenzio resta silenzio');
});

test('la dettatura montata mette ogni frase al suo posto, con le pause e il fondo prima', () => {
	const f = [
		{ campioni: new Float32Array(RATE * 2).fill(0.1) },
		{ campioni: new Float32Array(RATE).fill(0.2) }
	];
	const m = montaDettatura(f, [1, 0.5], 0.8);
	assert.equal(m.rate, RATE);
	assert.ok(Math.abs(m.durataS - (0.8 + 2 + 1 + 1 + 0.5)) < 1e-9);
	assert.deepEqual(
		m.tempi.map((t) => [+t.da.toFixed(3), +t.a.toFixed(3)]),
		[
			[0.8, 2.8],
			[3.8, 4.8]
		]
	);
	assert.equal(
		m.campioni[Math.round(0.5 * RATE)],
		0,
		'prima della frase: zero (il fondo lo mette il rumore)'
	);
	assert.equal(m.campioni[Math.round(1 * RATE)], Math.fround(0.1));
	assert.equal(m.campioni[Math.round(3 * RATE)], 0, 'nella pausa: zero');
	assert.throws(() => montaDettatura(f, [1]), /una pausa per ogni frase/);
});

test('la dettatura lunga è fatta perché un taglio fisso a 30 s cada dentro una frase, con una pausa lunga negli ultimi 10 s del primo pezzo', () => {
	// le durate di `frasi.json` sono quelle dei WAV di FLEURS (arrotondate al centesimo): la linea del tempo è la stessa che monta lo spec
	const f = frasi.lunga.map((x) => ({ campioni: new Float32Array(Math.round(x.secondi * RATE)) }));
	const { tempi } = montaDettatura(f, frasi.pauseDopoS, 0.8);
	const dentro = fraseAlSecondo(tempi, 30);
	assert.ok(dentro >= 0, 'a 30 s si sta parlando');
	assert.ok(
		30 - tempi[dentro].da > 1 && tempi[dentro].a - 30 > 1,
		'e non ai bordi della frase: un taglio lì spezzerebbe parole'
	);
	// una pausa di almeno 2 s dentro [20, 30]: è dove il taglio ai silenzi deve cadere (`taglio.rs`: gli ultimi 10 s del pezzo)
	const pause = tempi.slice(1).map((t, i) => ({ da: tempi[i].a, a: t.da }));
	assert.ok(
		pause.some((p) => p.da >= 20 && p.a <= 30 && p.a - p.da >= 2),
		`nessuna pausa di 2 s fra 20 e 30 s: ${JSON.stringify(pause)}`
	);
	// e dura oltre i 30 s di un pezzo, più di una volta (due tagli): la dettatura intera sta sotto i 120 s dell'app (`mic.rs`)
	const durata = tempi.at(-1).a + frasi.pauseDopoS.at(-1);
	assert.ok(durata > 60 && durata < 120, `durata ${durata}`);
	assert.ok(
		frasi.lunga.every((x) => x.testo.length > 20) && frasi.lunga.length === frasi.pauseDopoS.length
	);
});

test('gli errori si contano frase per frase: una parola sbagliata è della sua frase, una in più non è di nessuna', () => {
	const dette = [
		'Il curry è un piatto preparato con erbe.',
		'La matita si è rivelata una buona amica.',
		'Fine.'
	];
	const giusto =
		'il curry è un piatto preparato con erbe la matita si è rivelata una buona amica fine';
	const t0 = erroriPerFrase(dette, giusto);
	assert.equal(t0.errori, 0);
	assert.equal(t0.percento, 0);
	assert.deepEqual(
		t0.frasi.map((x) => x.parole),
		[8, 8, 1]
	);
	// una sostituita nella seconda
	const t1 = erroriPerFrase(dette, giusto.replace('matita', 'mattina'));
	assert.deepEqual(
		t1.frasi.map((x) => x.errori),
		[0, 1, 0]
	);
	// una mancante nella prima
	const t2 = erroriPerFrase(dette, giusto.replace('preparato ', ''));
	assert.deepEqual(
		t2.frasi.map((x) => x.errori),
		[1, 0, 0]
	);
	// una in più: sta a parte, e conta nel totale
	const t3 = erroriPerFrase(dette, giusto.replace('fine', 'fine fine'));
	assert.equal(t3.inserite, 1);
	assert.equal(t3.errori, 1);
	assert.ok(t3.frasi.every((x) => x.errori === 0));
	// niente trascritto: tutto è mancante
	assert.equal(erroriPerFrase(dette, '').percento, 100);
	// punteggiatura e maiuscole non contano; l'apostrofo resta nella parola
	assert.equal(erroriPerFrase(["L'acqua, bollita."], "l'acqua bollita").errori, 0);
});

test('il rumore, su stdout, è PCM 16 bit continuo al livello chiesto, e si ferma da solo se chi lo legge se ne va', async () => {
	const p = spawn(process.execPath, [join(MIC, 'rumore.mjs'), '0.02', String(RATE), '5'], {
		stdio: ['ignore', 'pipe', 'inherit']
	});
	const pezzi = [];
	let byte = 0;
	await new Promise((ok) => {
		p.stdout.on('data', (d) => {
			pezzi.push(d);
			byte += d.length;
			if (byte >= RATE * 2 * 2) ok(); // due secondi
		});
	});
	p.stdout.destroy(); // chi legge se ne va
	const uscito = await new Promise((ok) => {
		const t = setTimeout(() => (p.kill('SIGKILL'), ok(false)), 5000);
		p.once('exit', () => (clearTimeout(t), ok(true)));
	});
	assert.ok(uscito, 'chiuso il tubo, rumore.mjs deve fermarsi da solo');
	const b = Buffer.concat(pezzi);
	const c = new Float32Array(b.length >> 1);
	for (let i = 0; i < c.length; i++) c[i] = b.readInt16LE(i * 2) / 32768;
	assert.ok(Math.abs(rms(c) - 0.02) / 0.02 < 0.05, `livello ${rms(c)}`);
	// è lo stesso rumore dell'altra strada (stesso seme), campione per campione e senza buchi
	const atteso = rumore(200, 0.02, 5).map((x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767));
	for (let i = 0; i < 200; i++) assert.equal(b.readInt16LE(i * 2), atteso[i], `campione ${i}`);
});

const conUnshare =
	spawnSync('unshare', ['-Um', '--map-current-user', '--keep-caps', 'true']).status === 0;

test(
	'il server audio del computer, nascosto: dentro lo spazio dei nomi non ci si connette, fuori è intatto',
	{ skip: !conUnshare && 'niente spazio dei nomi senza root (unshare -Um) qui' },
	async () => {
		// un server finto al posto di quello del computer: `<XDG_RUNTIME_DIR>/pipewire-0` e `pulse/native`, due socket veri che accettano connessioni
		const d = tmp();
		const pulse = join(d, 'pulse');
		spawnSync('mkdir', ['-p', pulse]);
		const server = [join(d, 'pipewire-0'), join(pulse, 'native')].map((percorso) => {
			const s = createServer((c) => (c.on('error', () => {}), c.end('ciao')));
			return new Promise((ok) => s.listen(percorso, () => ok(s)));
		});
		const aperti = await Promise.all(server);
		const prova = (percorso) =>
			new Promise((ok) => {
				const c = connect(percorso);
				c.once('connect', () => (c.destroy(), ok('connesso')));
				c.once('error', (e) => ok(e.code));
			});
		try {
			assert.equal(
				await prova(join(d, 'pipewire-0')),
				'connesso',
				'prima di nascondere ci si connette'
			);
			// lo stesso controllo, dentro: stessa cartella, ma nascosta, e `PULSE_SERVER` che punta al socket di pulse
			const script = `
			const { connect } = require('node:net');
			const prova = (p) => new Promise((ok) => { const c = connect(p); c.once('connect', () => (c.destroy(), ok('connesso'))); c.once('error', (e) => ok(e.code)); });
			Promise.all([prova('${join(d, 'pipewire-0')}'), prova('${join(pulse, 'native')}')]).then((r) => console.log(JSON.stringify({ r, pulse: process.env.PULSE_SERVER ?? null })));`;
			const r = spawnSync(
				'unshare',
				[
					'-Um',
					'--map-current-user',
					'--keep-caps',
					'bash',
					join(MIC, 'nascondi-audio.sh'),
					process.execPath,
					'-e',
					script
				],
				{
					encoding: 'utf8',
					env: { ...process.env, XDG_RUNTIME_DIR: d, PULSE_SERVER: `unix:${join(pulse, 'native')}` }
				}
			);
			assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
			const { r: esiti, pulse: pulseDentro } = JSON.parse(r.stdout.trim().split('\n').at(-1));
			// PipeWire: il socket è coperto da /dev/null (rifiutato); pulse: la cartella è coperta da una vuota (il socket non c'è più)
			assert.deepEqual(
				esiti,
				['ECONNREFUSED', 'ENOENT'],
				'dentro, né PipeWire né pulse si raggiungono'
			);
			assert.equal(pulseDentro, null, 'e il processo non ha più la strada di PULSE_SERVER');
			assert.match(r.stderr, /nascosto a questo processo/);
			// fuori dallo spazio dei nomi niente è cambiato: i socket del computer sono ancora lì, e rispondono
			assert.equal(await prova(join(d, 'pipewire-0')), 'connesso');
			assert.equal(await prova(join(pulse, 'native')), 'connesso');
		} finally {
			for (const s of aperti) s.close();
		}
	}
);

test('se un pezzo del server audio manca, la prova dice «non gira qui, perché manca …» (uscita 3), senza avviare niente', () => {
	const radice = tmp(); // una radice vuota, e niente cerca nel sistema
	const c = spawnSync('bash', [join(MIC, 'audio-privato.sh'), 'controlla'], {
		encoding: 'utf8',
		env: { ...process.env, REASONANCE_AUDIO_RADICE: radice, REASONANCE_AUDIO_SOLO_RADICE: '1' }
	});
	assert.equal(c.status, 3, `${c.stdout}${c.stderr}`);
	for (const pezzo of [
		'pipewire',
		'wireplumber',
		'pw-cat',
		'pw-link',
		'il plugin ALSA di PipeWire'
	])
		assert.match(c.stdout, new RegExp(`^${pezzo} \\(`, 'm'), `${pezzo} non è nominato`);
	assert.match(c.stdout, /tools\/audio-senza-sudo\.sh/, 'e dice come rimetterli senza sudo');
	// il lanciatore lo ripete come «non gira qui», con l'uscita 3 che il giro intero legge
	if (process.platform !== 'linux') return;
	const r = spawnSync('bash', [join(QUI, 'microfono-virtuale.sh')], {
		encoding: 'utf8',
		env: { ...process.env, REASONANCE_AUDIO_RADICE: radice, REASONANCE_AUDIO_SOLO_RADICE: '1' },
		timeout: 60_000
	});
	assert.equal(r.status, 3, `${r.stdout}${r.stderr}`);
	assert.match(r.stdout, /^↷ il microfono virtuale non gira qui, perché manca /m);
	assert.doesNotMatch(r.stdout, /registri in /, 'non doveva cominciare');
	// niente è stato acceso: nessun server audio privato in quella radice
	assert.equal(existsSync(join(radice, 'run')), false);
});

test('senza-account.mjs conosce il passo «microfono», e il giro di `pnpm collauda` lo lancia', () => {
	const r = spawnSync('node', ['apps/desktop/e2e-tauri/senza-account.mjs', '--solo', 'nonesiste'], {
		cwd: new URL('..', import.meta.url),
		encoding: 'utf8',
		env: { ...process.env, REASONANCE_APP_VERA_LOCK: join(tmp(), 'turno.lock') }
	});
	if (process.platform !== 'linux') return;
	assert.match(r.stdout, /Ci sono: .*\bmicrofono\b/);
	const lanciatore = readFileSync(join(QUI, 'senza-account.mjs'), 'utf8');
	assert.match(lanciatore, /e2e-tauri\/microfono-virtuale\.sh/);
	assert.match(lanciatore, /gira\('microfono'\)/);
	// e `collauda.mjs` lancia senza-account.mjs, che è dove sta
	assert.match(
		readFileSync(join(import.meta.dirname, 'collauda.mjs'), 'utf8'),
		/e2e-tauri\/senza-account\.mjs/
	);
});

test('lo spec non dà niente per scontato: si salta da solo e dice perché se manca il microfono virtuale, e nessuna prova suona sul server del computer', () => {
	const spec = readFileSync(join(QUI, 'specs/voce-microfono-virtuale.e2e.js'), 'utf8');
	// ogni prova nomina la issue (il giro stampa «da fare»), e ogni prova si salta se il microfono virtuale non c'è
	const prove = [
		...spec.matchAll(
			/\n\tit\(`([^`]+)`, async function \(\) \{\n\t\tif \(!pronto\) return this\.skip\(\);/g
		)
	];
	const titoli = [...spec.matchAll(/\n\tit\(`/g)];
	assert.ok(titoli.length >= 6, 'le prove ci sono');
	assert.equal(prove.length, titoli.length, 'ogni prova comincia con «se non è pronto, salta»');
	assert.ok(prove.every((p) => /#385/.test(p[1]) || /\$\{COSA\}/.test(p[1])));
	// una prova che cade non lascia il microfono aperto alla prova dopo (il 09/12/2026 sul binario di prima di #407 ne cadevano tre per una)
	assert.match(
		spec,
		/afterEach\(async \(\) => \{\s*try \{\s*if \(!pronto \|\| !\(await \$\(FERMA\)\.isExisting\(\)\)\) return;\s*await \(await \$\(FERMA\)\)\.click\(\);/
	);
	// il microfono virtuale è disponibile solo col server audio PRIVATO: variabili di `audio-privato.sh`, mai quelle del computer
	const mic = readFileSync(join(MIC, 'microfono.mjs'), 'utf8');
	assert.match(mic, /REASONANCE_MIC_PW_CAT[\s\S]*XDG_RUNTIME_DIR[\s\S]*ALSA_CONFIG_PATH/);
});

const serverAudio = spawnSync('bash', [join(MIC, 'audio-privato.sh'), 'controlla'], {
	encoding: 'utf8'
});

test(
	'il server audio privato parte con l’uscita in un tubo senza appendere chi legge, si sente come sorgente predefinita, e «ferma» li ferma tutti',
	{
		skip:
			serverAudio.status !== 0 &&
			`non gira qui, perché manca: ${String(serverAudio.stdout).trim().split('\n').join('; ')}`
	},
	async () => {
		// un percorso corto: il socket di PipeWire non si apre oltre ~100 caratteri
		const c = mkdtempSync(
			join(process.env.TMPDIR?.length < 40 ? process.env.TMPDIR : '/tmp', 'rsn-mic-t-')
		);
		const r = spawnSync('bash', [join(MIC, 'audio-privato.sh'), 'avvia', c], {
			encoding: 'utf8',
			timeout: 30_000 // se i demoni tenessero aperto il tubo, qui si resterebbe appesi (era il difetto della prima versione)
		});
		try {
			assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
			assert.match(
				r.stdout,
				/sorgente predefinita: microfono_virtuale, uscita predefinita: uscita_nulla/
			);
			const ambiente = readFileSync(join(c, 'ambiente.sh'), 'utf8');
			assert.match(ambiente, new RegExp(`XDG_RUNTIME_DIR="${c}/run"`));
			assert.match(
				ambiente,
				/PULSE_SERVER="unix:[^"]*nessun-pulse"/,
				'un client pulse non ripiega sul server del computer'
			);
			assert.match(ambiente, new RegExp(`ALSA_CONFIG_PATH="${c}/audio/alsa.conf"`));
			assert.match(
				readFileSync(join(c, 'audio/alsa.conf'), 'utf8'),
				/pcm\.!default \{ type pipewire/
			);
			// i due demoni ci sono, e i loro pid sono quelli veri (non di una subshell)
			const pid = (n) => Number(readFileSync(join(c, 'audio', `${n}.pid`), 'utf8'));
			const nome = (p) =>
				existsSync(`/proc/${p}/comm`) ? readFileSync(`/proc/${p}/comm`, 'utf8').trim() : null;
			assert.equal(nome(pid('pipewire')), 'pipewire');
			assert.equal(nome(pid('wireplumber')), 'wireplumber');
		} finally {
			spawnSync('bash', [join(MIC, 'audio-privato.sh'), 'ferma', c]);
		}
		let vivi = true;
		for (let i = 0; i < 50 && vivi; i++) {
			vivi = ['pipewire', 'wireplumber'].some((n) => {
				const p = Number(readFileSync(join(c, 'audio', `${n}.pid`), 'utf8'));
				return existsSync(`/proc/${p}/comm`);
			});
			if (vivi) await new Promise((ok) => setTimeout(ok, 100));
		}
		assert.equal(vivi, false, 'dopo «ferma» i demoni sono ancora vivi');
	}
);

test('nel giro senza account il microfono che non può girare non è un rosso né un «tutto verde»: «non gira qui, perché manca …»', () => {
	if (process.platform !== 'linux') return;
	const r = spawnSync('node', ['apps/desktop/e2e-tauri/senza-account.mjs', '--solo', 'microfono'], {
		cwd: new URL('..', import.meta.url),
		encoding: 'utf8',
		env: {
			...process.env,
			REASONANCE_APP_VERA_LOCK: join(tmp(), 'turno.lock'),
			REASONANCE_AUDIO_RADICE: tmp(),
			REASONANCE_AUDIO_SOLO_RADICE: '1'
		},
		timeout: 60_000
	});
	assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
	assert.match(r.stdout, /↷ non gira qui/);
	assert.match(
		r.stdout,
		/Non gira qui, per un pezzo che manca: la voce dal microfono virtuale \(manca pipewire/
	);
	assert.match(r.stdout, /nessun rosso, ma la voce dal microfono virtuale non ha girato/);
	assert.doesNotMatch(r.stdout, /tutte le prove senza account verdi/);
});
