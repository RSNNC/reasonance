import { test, expect, beforeEach, afterEach } from 'vitest';

/**
 * Una cartella da fuori (#404): `reasonance <cartella>`. Il lato Rust la controlla; la finestra apre una chat nuova in quella
 * cartella, riusando la chat vuota se c'è, e se la cartella non si apre lo dice con il percorso e il perché, senza toccare
 * le chat.
 */
import { Finestra } from '../src/lib/lavoro/finestra.svelte';
import { cartellaDellAvvio } from '../src/lib/lavoro/daFuori';
import { avvisi, togli } from '../src/lib/avvisi.svelte';
import type { UiMessage } from '../src/lib/chat/types';
import { ui } from '../src/lib/lavoro/stato.svelte';

type Interni = { __TAURI_INTERNALS__?: unknown };
const w = window as unknown as Interni;

beforeEach(() => {
	localStorage.clear();
	for (const a of [...avvisi]) togli(a.id);
});
afterEach(() => {
	ui.agenteLavora = false;
	delete w.__TAURI_INTERNALS__;
	for (const a of [...avvisi]) togli(a.id);
});

const unMessaggio: UiMessage[] = [{ id: 'm1', role: 'user', blocks: [], at: 1 }];

test('#404 la cartella arriva e la chat vuota diventa la chat di quella cartella', () => {
	const finestra = new Finestra();
	const vuota = finestra.store.currentId;
	finestra.apriDaFuori({
		cartella: '/workspace/negozio',
		chiesto: '/workspace/negozio',
		problema: null
	});
	expect(finestra.store.currentId, 'riusa la chat vuota').toBe(vuota);
	expect(finestra.store.current?.projectDir).toBe('/workspace/negozio');
	expect(avvisi.length).toBe(0);
});

test('#404 con una chat già cominciata se ne apre una nuova, e quella di prima non cambia', () => {
	const finestra = new Finestra();
	const prima = finestra.store.currentId ?? '';
	finestra.store.setMessages(prima, unMessaggio);
	finestra.store.setProjectDir(prima, '/workspace/vecchio');
	finestra.apriDaFuori({ cartella: '/workspace/negozio', chiesto: 'negozio', problema: null });
	expect(finestra.store.currentId).not.toBe(prima);
	expect(finestra.store.current?.projectDir).toBe('/workspace/negozio');
	expect(finestra.store.chats.find((c) => c.id === prima)?.projectDir).toBe('/workspace/vecchio');
});

test('#426 mentre l’AI lavora in un’altra cartella non si cambia chat: lo si dice, e la cartella si apre solo se la persona lo chiede', () => {
	const finestra = new Finestra();
	const prima = finestra.store.currentId ?? '';
	finestra.store.setMessages(prima, unMessaggio);
	finestra.store.setProjectDir(prima, '/workspace/sito-statico');
	ui.agenteLavora = true;
	finestra.apriDaFuori({ cartella: '/workspace/bottega-npm', chiesto: '.', problema: null });
	expect(finestra.store.currentId, 'il lavoro non si ferma').toBe(prima);
	expect(avvisi).toHaveLength(1);
	expect(avvisi[0]!.titolo).toBe(`${finestra.ai.nome} sta lavorando in sito-statico`);
	expect(avvisi[0]!.dettaglio).toContain(
		'Se apri bottega-npm adesso, il lavoro in questa chat si ferma'
	);
	expect(avvisi[0]!.azione?.nome).toBe('Apri bottega-npm lo stesso');
	avvisi[0]!.azione!.fa();
	expect(finestra.store.currentId).not.toBe(prima);
	expect(finestra.store.current?.projectDir).toBe('/workspace/bottega-npm');
});

test('#426 mentre l’AI lavora, la stessa cartella di nuovo (`reasonance .` nel progetto che si guarda) non disturba', () => {
	const finestra = new Finestra();
	const prima = finestra.store.currentId ?? '';
	finestra.store.setMessages(prima, unMessaggio);
	finestra.store.setProjectDir(prima, '/workspace/sito-statico');
	ui.agenteLavora = true;
	finestra.apriDaFuori({ cartella: '/workspace/sito-statico', chiesto: '.', problema: null });
	expect(avvisi).toHaveLength(0);
	expect(finestra.store.current?.projectDir).toBe('/workspace/sito-statico');
});

test('#404 la cartella non si apre: avviso con il percorso e il perché, le chat restano come sono', () => {
	const finestra = new Finestra();
	const prima = finestra.store.currentId;
	const quante = finestra.store.chats.length;
	finestra.apriDaFuori({
		cartella: null,
		chiesto: '/workspace/non-c-e',
		problema: "Questa cartella non c'è."
	});
	expect(avvisi.map((a) => a.titolo)).toEqual(['Non riesco ad aprire /workspace/non-c-e']);
	expect(avvisi[0]!.dettaglio).toBe("Questa cartella non c'è.");
	expect(finestra.store.currentId).toBe(prima);
	expect(finestra.store.chats.length).toBe(quante);
	expect(finestra.store.current?.projectDir).toBeUndefined();
});

test('#404 all’avvio si chiede al lato Rust una volta, col suo comando', async () => {
	const chiesti: string[] = [];
	w.__TAURI_INTERNALS__ = {
		invoke: async (cmd: string) => {
			chiesti.push(cmd);
			return chiesti.length === 1 ? { cartella: '/a', chiesto: '/a', problema: null } : null;
		}
	};
	expect(await cartellaDellAvvio()).toEqual({ cartella: '/a', chiesto: '/a', problema: null });
	expect(await cartellaDellAvvio(), 'la seconda volta non c’è più').toBeNull();
	expect(chiesti).toEqual(['da_fuori_iniziale', 'da_fuori_iniziale']);
});

test('#404 il lato Rust non risponde all’avvio: la persona lo legge, e le chat non cambiano', async () => {
	w.__TAURI_INTERNALS__ = {
		invoke: async () => {
			throw new Error('da_fuori_iniziale not allowed');
		}
	};
	const finestra = new Finestra();
	const prima = finestra.store.currentId;
	await finestra.apriLaCartellaDellAvvio();
	expect(avvisi.map((a) => a.titolo)).toEqual([
		"Non riesco a leggere la cartella chiesta all'avvio"
	]);
	expect(avvisi[0]!.dettaglio).toContain('not allowed');
	expect(finestra.store.currentId).toBe(prima);
});

test('#404 all’avvio senza cartella non succede niente', async () => {
	w.__TAURI_INTERNALS__ = { invoke: async () => null };
	const finestra = new Finestra();
	const prima = finestra.store.currentId;
	await finestra.apriLaCartellaDellAvvio();
	expect(avvisi.length).toBe(0);
	expect(finestra.store.currentId).toBe(prima);
	expect(finestra.store.current?.projectDir).toBeUndefined();
});
