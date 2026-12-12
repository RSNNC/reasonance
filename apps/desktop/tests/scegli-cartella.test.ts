import { test, expect, beforeEach, afterEach } from 'vitest';

/**
 * Scegliere una cartella (#349). Il selettore del sistema è un comando dell'app vera (`pick_project_folder`): se non si apre
 * (il sistema non ha un selettore, il comando è rifiutato), la persona deve saperlo. Prima l'errore era ingoiato e il clic
 * sembrava non fare niente. Annullare il selettore, invece, non è un errore: non cambia niente e non dice niente.
 */
import { Finestra } from '../src/lib/lavoro/finestra.svelte';
import { avvisi, togli } from '../src/lib/avvisi.svelte';

type Interni = { __TAURI_INTERNALS__?: unknown };
const w = window as unknown as Interni;

function conSelettore(risposta: () => Promise<unknown>) {
	w.__TAURI_INTERNALS__ = {
		invoke: async (cmd: string) => {
			if (cmd === 'pick_project_folder') return risposta();
			return null;
		}
	};
}

beforeEach(() => {
	for (const a of [...avvisi]) togli(a.id);
});
afterEach(() => {
	delete w.__TAURI_INTERNALS__;
	for (const a of [...avvisi]) togli(a.id);
});

test('#349 il selettore non si apre: la persona lo legge in un avviso, con il perché', async () => {
	conSelettore(() => Promise.reject(new Error('nessun selettore di cartelle sul sistema')));
	const finestra = new Finestra();
	const scelta = await finestra.scegliCartella();
	expect(scelta).toBeUndefined();
	expect(avvisi.length, 'un avviso, non il silenzio').toBe(1);
	expect(avvisi[0]!.titolo).toBe('Non riesco ad aprire la finestra per scegliere la cartella');
	expect(avvisi[0]!.dettaglio).toContain('nessun selettore di cartelle sul sistema');
});

test('#349 «Apri una cartella…» in chat con il selettore rotto: l’avviso c’è e la chat non cambia', async () => {
	conSelettore(() => Promise.reject('comando non permesso'));
	const finestra = new Finestra();
	const id = finestra.store.currentId ?? '';
	const prima = finestra.store.chats.find((c) => c.id === id)?.projectDir;
	expect(await finestra.legaCartella(id)).toBeUndefined();
	expect(finestra.store.chats.find((c) => c.id === id)?.projectDir).toBe(prima);
	expect(avvisi.map((a) => a.titolo)).toEqual([
		'Non riesco ad aprire la finestra per scegliere la cartella'
	]);
});

test('#349 la scelta nel Codice con il selettore rotto: avviso, e il Codice resta dov’era', async () => {
	conSelettore(() => Promise.reject(new Error('rotto')));
	const finestra = new Finestra();
	await finestra.cartellaNelCodice();
	expect(finestra.cartellaCodice).toBeUndefined();
	expect(avvisi.length).toBe(1);
});

test('#349 la persona annulla il selettore: nessun avviso, nessun cambiamento', async () => {
	conSelettore(async () => null);
	const finestra = new Finestra();
	expect(await finestra.scegliCartella()).toBeUndefined();
	expect(avvisi.length).toBe(0);
});

test('#349 la persona sceglie una cartella: arriva il percorso, nessun avviso', async () => {
	conSelettore(async () => '/home/dev/lavoro/negozio');
	const finestra = new Finestra();
	expect(await finestra.scegliCartella()).toBe('/home/dev/lavoro/negozio');
	expect(avvisi.length).toBe(0);
});

test('#349 «Una cartella» nell’anteprima con il selettore rotto: avviso, e l’anteprima non cambia', async () => {
	conSelettore(() => Promise.reject(new Error('rotto')));
	const finestra = new Finestra();
	await finestra.cartellaInAnteprima();
	expect(finestra.previewStore.source).toBeNull();
	expect(avvisi.length).toBe(1);
	expect(avvisi[0]!.titolo).toBe('Non riesco a mostrare questa cartella');
});
