import { test, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import MessaggioInAttesa from '../src/lib/interfaccia/conversazione/MessaggioInAttesa.svelte';
import MessaggioPreso from '../src/lib/interfaccia/conversazione/MessaggioPreso.svelte';
import Turno from '../src/lib/interfaccia/conversazione/Turno.svelte';
import type { MessaggioInAttesa as InAttesa } from '../src/lib/chat/turno.svelte';
import type { PresoUiBlock, UiMessage } from '../src/lib/chat/types';

// #396, sesto giro: le parti della pagina indicate con un messaggio si disegnano con le loro parole, e due parti possono avere lo stesso nome («l'immagine», «il titolo»): `nomeDellaParte`
// dà lo stesso nome a elementi simili. Una chiave per nome faceva cadere il disegno (`each_key_duplicate`, che in sviluppo è un errore). Per ogni seme una lista di nomi con dei doppioni
// apposta, nei tre posti dove si disegnano: il messaggio in attesa, quello preso, la domanda del turno. Il seme si stampa a ogni rosso.

const SEMI = Number(import.meta.env.VITE_PROPRIETA_SEMI_PARTI ?? 200);
const NOMI = ['l’immagine', 'il titolo', 'il pulsante', 'l’immagine', 'il titolo «Benvenuto»'];

function mulberry32(a: number) {
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
const nomiDelSeme = (seme: number): string[] => {
	const caso = mulberry32(seme * 104729);
	const n = 2 + Math.floor(caso() * 4);
	const nomi = Array.from({ length: n }, () => NOMI[Math.floor(caso() * NOMI.length)]!);
	// almeno due uguali: è il caso del rilievo
	nomi[n - 1] = nomi[0]!;
	return nomi;
};

const messaggio = (nomi: string[]): InAttesa => ({
	id: 'a1',
	testo: 'Metti il numero accanto a queste.',
	immagini: [],
	documenti: [],
	parti: { nomi, contesto: '' },
	at: 1,
	dettato: false,
	chi: 'cli',
	stato: 'attesa',
	turno: 't1'
});

test(`parti indicate con nomi uguali: il messaggio in attesa, quello preso e la domanda del turno si disegnano con tutte le parti (${SEMI} semi)`, async () => {
	const rossi: string[] = [];
	for (let seme = 1; seme <= SEMI; seme++) {
		const nomi = nomiDelSeme(seme);
		try {
			const a = await render(MessaggioInAttesa, {
				messaggio: messaggio(nomi),
				nomeAi: 'Claude',
				onRitira: () => {},
				onMandaOra: () => {}
			});
			if (a.container.querySelectorAll('.parte').length !== nomi.length)
				rossi.push(
					`seme ${seme}: il messaggio in attesa disegna ${a.container.querySelectorAll('.parte').length} parti su ${nomi.length}`
				);
			await a.unmount();
			const blocco: PresoUiBlock = {
				kind: 'preso',
				id: 'p1',
				testo: 'Metti il numero.',
				at: 1,
				parti: nomi
			};
			const p = await render(MessaggioPreso, { blocco });
			if (p.container.querySelectorAll('.parte').length !== nomi.length)
				rossi.push(
					`seme ${seme}: il messaggio preso disegna ${p.container.querySelectorAll('.parte').length} parti su ${nomi.length}`
				);
			await p.unmount();
			const domanda = {
				id: 'd1',
				role: 'user',
				at: 1,
				parti: nomi,
				blocks: [
					{ kind: 'text', id: 'x1', role: 'user', sentences: ['Fammi una pagina.'], draft: '' }
				]
			} as UiMessage;
			const t = await render(Turno, { domanda, nomeAi: 'Claude', inAttesa: false });
			if (t.container.querySelectorAll('.turno__domanda .parte').length !== nomi.length)
				rossi.push(
					`seme ${seme}: la domanda del turno disegna ${t.container.querySelectorAll('.turno__domanda .parte').length} parti su ${nomi.length}`
				);
			await t.unmount();
		} catch (e) {
			rossi.push(`seme ${seme} (${nomi.join(' | ')}): ${String(e).slice(0, 140)}`);
		}
		if (rossi.length >= 8) break;
	}
	if (rossi.length) console.log(rossi.join('\n'));
	expect(rossi).toEqual([]);
}, 300_000);
