#!/usr/bin/env node
// Il rumore di fondo del microfono virtuale (#385), senza fine, su stdout come PCM 16 bit mono: `node rumore.mjs <rms> | pw-cat -p -a …`.
//
// Un microfono vero non ha mai il silenzio digitale: sente una stanza. E la regola del fine-parlato (`fine_parlato.rs`) misura il
// silenzio come il livello più basso degli ultimi 10 s: se il microfono suonasse zeri fra una frase e l'altra, il «fondo» sarebbe a
// -100 dB e il rumore che arriva dopo non sarebbe mai silenzio. Questo strato non si ferma finché chi lo legge non chiude il tubo.
//
//   node rumore.mjs 0.016          # una ventola, 10 dB sotto il parlato a 0,05
//   node rumore.mjs 0.0005 16000 7 # una stanza, frequenza e seme
import { RATE, RumoreDiVentola } from './parlato.mjs';

const livello = Number(process.argv[2]);
const rate = Number(process.argv[3] ?? RATE);
const seme = Number(process.argv[4] ?? 1);
if (!(livello >= 0) || !(rate > 0)) {
	console.error('uso: rumore.mjs <rms 0-1> [frequenza] [seme]');
	process.exit(2);
}

const fonte = new RumoreDiVentola({ rate, rms: livello, seme });
const BLOCCO = Math.round(rate / 50); // 20 ms
// se chi legge se ne va, si smette (senza questo `node` muore con un EPIPE rumoroso)
process.stdout.on('error', () => process.exit(0));
// se chi ci ha lanciato sparisce (il tubo resta aperto da un altro), non si resta a girare per sempre
if (process.env.RUMORE_PADRE) {
	const padre = Number(process.env.RUMORE_PADRE);
	setInterval(() => {
		try {
			process.kill(padre, 0);
		} catch {
			process.exit(0);
		}
	}, 1000).unref();
}

async function scrivi() {
	for (;;) {
		const c = fonte.riempi(BLOCCO);
		const b = Buffer.alloc(c.length * 2);
		for (let i = 0; i < c.length; i++)
			b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, c[i])) * 32767), i * 2);
		// il passo lo dà la contropressione del tubo: pw-cat legge in tempo reale, e noi stiamo un po' avanti
		if (!process.stdout.write(b)) await new Promise((ok) => process.stdout.once('drain', ok));
	}
}
scrivi();
