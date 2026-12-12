import { test, expect, beforeEach } from 'vitest';
import { leggiModelli, startupState } from '../src/lib/transport/startupState.svelte';

// #350 — l'ultimo elenco dei modelli di ogni CLI si ricorda fra un avvio e l'altro: la CLI ci mette qualche secondo a
// dirlo, e senza il menu aperto subito cambiava sotto il cursore.

beforeEach(() => localStorage.clear());

test('l’elenco detto dalla CLI si ricorda e torna all’avvio dopo', () => {
	startupState.setModelli('claude', [
		{ id: 'opus', nome: 'Opus 5.5', descrizione: null },
		{ id: 'fable', nome: 'Fable 5.1', descrizione: 'For your toughest challenges' }
	]);
	expect(leggiModelli().claude?.map((m) => m.id)).toEqual(['opus', 'fable']);
});

test('un valore rovinato non mette voci vuote nel menu', () => {
	localStorage.setItem(
		'reasonance-modelli-cli',
		JSON.stringify({
			claude: [{ id: 'opus', nome: 'Opus 5.5' }, 'sonnet', { id: '' }, null],
			codex: 7
		})
	);
	expect(leggiModelli()).toEqual({ claude: [{ id: 'opus', nome: 'Opus 5.5' }] });
	localStorage.setItem('reasonance-modelli-cli', 'non è json');
	expect(leggiModelli()).toEqual({});
});
