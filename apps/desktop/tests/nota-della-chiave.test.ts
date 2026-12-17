import { test, expect } from 'vitest';
import codex from '../src/lib/transport/recipes/codex.json';
import qwen from '../src/lib/transport/recipes/qwen.json';
import { notaModo } from '../src/lib/transport/collega.svelte';
import type { LoginMethod, TransportRecipe } from '@reasonance/addon-contract';

/**
 * #391: la nota sotto «con una chiave» diceva a tutte le AI «resta nel portachiavi del computer». Per Codex era falso: la
 * chiave la riceve una volta (stdin) e la salva nei suoi file. Il portachiavi vale solo quando la tiene Reasonance (env).
 */
const modo = (r: unknown, id: string) =>
	(r as TransportRecipe).login!.methods.find((x) => x.id === id) as LoginMethod;

test('Codex conserva la chiave nei suoi file: la nota non dice portachiavi', () => {
	const nota = notaModo(modo(codex, 'chiave'), 'Codex');
	expect(nota).toBe('Codex salva la chiave nei suoi file su questo computer.');
	expect(nota).not.toMatch(/portachiavi/);
});

test('la chiave di Qwen la tiene Reasonance: la nota dice il portachiavi', () => {
	expect(notaModo(modo(qwen, 'coding-plan'), 'Qwen Code')).toBe(
		'Incolli la chiave: resta nel portachiavi del computer.'
	);
});

test('gli altri modi tengono la loro nota', () => {
	expect(notaModo(modo(qwen, 'terminale'), 'Qwen Code')).toBe(
		'Si apre il terminale con il comando già scritto.'
	);
});
