import { test, expect, beforeEach } from 'vitest';
import { ricordaChat, ricordaPagina, ultimaChat, ultimaPagina } from '../src/lib/lavoro/contesto';

// Dove eri (#287): la chat aperta e la cartella che il risultato mostrava. Un valore guasto è come nessun valore.

beforeEach(() => localStorage.clear());

test('la chat aperta si ricorda e si toglie', () => {
	expect(ultimaChat()).toBeNull();
	ricordaChat('chat-1');
	expect(ultimaChat()).toBe('chat-1');
	ricordaChat(null);
	expect(ultimaChat()).toBeNull();
});

test('la cartella mostrata si ricorda con la sua chat e il suo nome', () => {
	expect(ultimaPagina()).toBeNull();
	ricordaPagina({ chat: 'chat-1', path: '/home/persona/progetti/ricette', label: 'ricette' });
	expect(ultimaPagina()).toEqual({
		chat: 'chat-1',
		path: '/home/persona/progetti/ricette',
		label: 'ricette'
	});
	ricordaPagina(null);
	expect(ultimaPagina()).toBeNull();
});

test('un valore guasto o di un’altra forma non rompe niente: è come nessun valore', () => {
	localStorage.setItem('reasonance-ultima-pagina', '{non è json');
	expect(ultimaPagina()).toBeNull();
	localStorage.setItem('reasonance-ultima-pagina', JSON.stringify({ chat: 1, path: 'x' }));
	expect(ultimaPagina()).toBeNull();
	localStorage.setItem('reasonance-ultima-pagina', '"una stringa"');
	expect(ultimaPagina()).toBeNull();
});
