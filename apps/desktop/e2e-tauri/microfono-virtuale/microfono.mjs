// Il microfono virtuale visto dalla prova (#385): accendere il rumore di fondo, suonare una dettatura, guardare a chi è collegata la
// sorgente. Il server audio è quello PRIVATO di `audio-privato.sh`, che scrive le variabili (`REASONANCE_MIC_*`, `XDG_RUNTIME_DIR`): senza
// di lui niente di qui funziona, e `disponibile()` lo dice.
import { spawn, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { RATE } from './parlato.mjs';

const QUI = import.meta.dirname;
const env = () => process.env;

/** C'è il server audio privato, e questa prova lo usa (non quello del computer)? */
export function disponibile() {
	const e = env();
	return !!(
		e.REASONANCE_MIC_PW_CAT &&
		e.REASONANCE_MIC_INGRESSO &&
		e.XDG_RUNTIME_DIR &&
		e.ALSA_CONFIG_PATH
	);
}

/** Aspetta l'uscita di un processo, al più `ms`; se non esce lo ferma con un segnale più forte. */
function aspettaUscita(p, ms = 3000) {
	return new Promise((ok) => {
		if (p.exitCode !== null || p.signalCode !== null) return ok();
		const t = setTimeout(() => p.kill('SIGKILL'), ms);
		p.once('exit', () => (clearTimeout(t), ok()));
	});
}

/** I collegamenti del server audio privato (`pw-link -l`): «sorgente:porta» seguito da «|-> chi l'ascolta». */
export function collegamenti() {
	const r = spawnSync(env().REASONANCE_MIC_PW_LINK, ['-l'], { encoding: 'utf8', env: env() });
	return `${r.stdout ?? ''}${r.stderr ?? ''}`;
}

/**
 * Il principio del nome del nodo che PipeWire dà alla cattura dell'app: `alsa_capture.` se l'app arriva per ALSA (il server privato di
 * sempre), `cpal-pulseaudio-` se arriva per il protocollo di Pulse, come in vibedrive (`REASONANCE_AUDIO_COME_VIBEDRIVE=1`, #427).
 */
export const FLUSSO_APP = process.env.REASONANCE_AUDIO_COME_VIBEDRIVE
	? 'cpal-pulseaudio-'
	: 'alsa_capture.';

/**
 * Chi suona nell'uscita del server privato adesso (`uscita_nulla`): i nomi dei nodi collegati al suo ingresso. La lettura ad alta voce
 * dell'app, quando il suono arriva davvero al server, è uno di loro (#427: con ALSA su «null» non c'era nessuno).
 */
export function chiSuona() {
	const righe = collegamenti().split('\n');
	const nodi = [];
	for (let i = 0; i < righe.length; i++) {
		if (!righe[i].startsWith('uscita_nulla:')) continue;
		for (let j = i + 1; j < righe.length && righe[j].startsWith('  '); j++) {
			const m = righe[j].match(/\|<-\s+([^:]+):/);
			if (m) nodi.push(m[1]);
		}
	}
	return nodi;
}

/** I flussi che ascoltano il microfono virtuale adesso: i nomi dei loro nodi (`alsa_capture.reasonance` per l'app, ecc.). */
export function chiAscolta() {
	const sorgente = env().REASONANCE_MIC_SORGENTE;
	const righe = collegamenti().split('\n');
	const nodi = [];
	for (let i = 0; i < righe.length; i++) {
		if (!righe[i].startsWith(`${sorgente}:`)) continue;
		for (let j = i + 1; j < righe.length && righe[j].startsWith('  '); j++) {
			const m = righe[j].match(/\|->\s+([^:]+):/);
			if (m) nodi.push(m[1]);
		}
	}
	return nodi;
}

/**
 * Come il flusso di cattura dell'app ha aperto il microfono: frequenza, canali e formato che ha negoziato col server (`pw-dump`), per dire
 * che cosa ha scelto cpal. `undefined` se `pw-dump` non c'è o il flusso non c'è.
 * @returns {{ nodo: string, rate: number, canali: number, formato: string } | undefined}
 */
export function formatoDelFlusso(prefisso = FLUSSO_APP) {
	const pwDump = env().REASONANCE_MIC_PW_DUMP;
	if (!pwDump) return undefined;
	const r = spawnSync(pwDump, [], { encoding: 'utf8', env: env(), maxBuffer: 16 * 1024 * 1024 });
	try {
		for (const o of JSON.parse(r.stdout)) {
			const nome = o?.info?.props?.['node.name'];
			if (o.type !== 'PipeWire:Interface:Node' || !nome?.startsWith(prefisso)) continue;
			const f = o.info.params?.Format?.[0];
			if (f) return { nodo: nome, rate: f.rate, canali: f.channels, formato: f.format };
		}
	} catch {
		/* pw-dump non ha risposto: niente da dire */
	}
	return undefined;
}

/**
 * Il rumore di fondo, acceso: `node rumore.mjs <rms> | pw-cat -p …` sull'ingresso del microfono virtuale. Parte, e si aspetta che sia
 * collegato (il fondo di una stanza c'è già quando una persona comincia a parlare). Si somma al parlato, che arriva su un altro flusso.
 * @returns {Promise<{ ferma: () => Promise<void> }>}
 */
export async function avviaRumore(livello, seme = 1) {
	const e = env();
	const gen = spawn(
		process.execPath,
		[resolve(QUI, 'rumore.mjs'), String(livello), String(RATE), String(seme)],
		{
			env: { ...e, RUMORE_PADRE: String(process.pid) },
			stdio: ['ignore', 'pipe', 'inherit']
		}
	);
	const pw = spawn(
		e.REASONANCE_MIC_PW_CAT,
		[
			'-p',
			'-a',
			'--rate',
			String(RATE),
			'--channels',
			'1',
			'--format',
			's16',
			'--target',
			e.REASONANCE_MIC_INGRESSO,
			'-P',
			'node.name=rumore-di-prova',
			'-'
		],
		{ env: e, stdio: ['pipe', 'ignore', 'inherit'] }
	);
	gen.stdout.pipe(pw.stdin);
	// se uno dei due cade, il tubo si chiude e l'altro lo segue; qui basta non lasciare errori non gestiti
	for (const p of [gen, pw]) p.on('error', () => {});
	pw.stdin.on('error', () => {});
	const fine = Date.now() + 8000;
	while (Date.now() < fine && !collegamenti().includes('rumore-di-prova:output'))
		await new Promise((ok) => setTimeout(ok, 100));
	if (!collegamenti().includes('rumore-di-prova:output'))
		throw new Error('il rumore di fondo non si collega al microfono virtuale in 8 s');
	return {
		ferma: async () => {
			pw.kill('SIGTERM');
			gen.kill('SIGTERM');
			await Promise.all([aspettaUscita(pw), aspettaUscita(gen)]);
		}
	};
}

/** Suona un WAV nel microfono virtuale, in tempo reale; torna quando il file è finito. */
export function suona(percorsoWav, nome = 'parlato-di-prova') {
	const e = env();
	return new Promise((ok, no) => {
		const pw = spawn(
			e.REASONANCE_MIC_PW_CAT,
			['-p', '--target', e.REASONANCE_MIC_INGRESSO, '-P', `node.name=${nome}`, percorsoWav],
			{
				env: e,
				stdio: ['ignore', 'ignore', 'pipe']
			}
		);
		let errori = '';
		pw.stderr.on('data', (d) => (errori += d));
		pw.on('error', no);
		pw.on('exit', (codice) =>
			codice === 0 ? ok() : no(new Error(`pw-cat ha chiuso con ${codice}: ${errori.trim()}`))
		);
	});
}
