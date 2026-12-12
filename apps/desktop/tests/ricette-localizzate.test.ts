import { test, expect, afterEach } from 'vitest';
import it from '../messages/it.json';
import claude from '../src/lib/transport/recipes/claude.json';
import antigravity from '../src/lib/transport/recipes/antigravity.json';
import qwen from '../src/lib/transport/recipes/qwen.json';
import codex from '../src/lib/transport/recipes/codex.json';
import opencode from '../src/lib/transport/recipes/opencode.json';
import qoder from '../src/lib/transport/recipes/qoder.json';
import { localizzaRicetta } from '../src/lib/transport/recipes';
import { baseLocale, overwriteGetLocale } from '../src/lib/paraglide/runtime.js';
import type { TransportRecipe } from '@reasonance/addon-contract';

/**
 * I testi delle sei ricette (come si presenta la CLI, i modi di accedere e i loro suggerimenti) sono nel JSON in
 * italiano; nell'app li dicono i messaggi `transport_ricetta_<cli>_…` (#383). In italiano la ricetta deve restare
 * identica al suo JSON (le prove e i luoghi cercano quelle parole), e ogni testo ha la sua voce: senza, la ricetta
 * resterebbe in italiano anche in inglese, in silenzio.
 */
const RICETTE = [claude, antigravity, qwen, codex, opencode, qoder] as unknown as TransportRecipe[];

afterEach(() => overwriteGetLocale(() => baseLocale));

const INIZIO_COLLEGA = 'Apri un terminale, scrivi';

/** I pezzi come li dà `localizzaRicetta`: la frase di «Collega» comincia con «Apri un terminale, scrivi », poi i pezzi del JSON. */
const connectIntero = (r: TransportRecipe) => {
	const [primo, ...resto] = r.presentation.connect;
	return typeof primo === 'string'
		? [`${INIZIO_COLLEGA} ${primo}`, ...resto]
		: [`${INIZIO_COLLEGA} `, primo, ...resto];
};

const sanifica = (id: string) => id.replace(/[^a-z0-9]+/gi, '_').toLowerCase();

/** Le voci che ogni ricetta deve avere, con ciò che dice il JSON. */
function voci(r: TransportRecipe): [string, string][] {
	const k = `transport_ricetta_${r.cliId}`;
	const parti = (p: readonly (string | { code: string })[]) => {
		let n = 0;
		return p.map((x) => (typeof x === 'string' ? x : `{comando${++n}}`)).join('');
	};
	const out: [string, string][] = [
		[`${k}_menu`, r.presentation.menuLabel],
		[`${k}_come`, r.presentation.connectedVia],
		[`${k}_impostazioni`, r.presentation.settingsLine],
		// la frase intera, non solo i pezzi dopo «scrivi»: in un'altra lingua l'ordine cambia
		[`${k}_collega`, `${INIZIO_COLLEGA} ${parti(r.presentation.connect)}`]
	];
	for (const mt of r.login?.methods ?? []) {
		const km = `${k}_accesso_${sanifica(mt.id)}`;
		out.push([`${km}_etichetta`, mt.label]);
		if (mt.hint) out.push([`${km}_suggerimento`, parti(mt.hint)]);
		for (const c of mt.key?.choices ?? []) out.push([`${km}_scelta_${sanifica(c.id)}`, c.label]);
	}
	return out;
}

test('in italiano la ricetta localizzata è identica al suo JSON, con la frase di «Collega» intera', () => {
	for (const r of RICETTE) {
		const l = localizzaRicetta(r);
		expect(l, r.cliId).toEqual({
			...r,
			presentation: { ...r.presentation, connect: connectIntero(r) }
		});
		const frase = l.presentation.connect.map((p) => (typeof p === 'string' ? p : p.code)).join('');
		expect(frase.startsWith('Apri un terminale, scrivi '), r.cliId).toBe(true);
	}
});

test('ogni testo di ogni ricetta ha la sua voce, e dice lo stesso del JSON', () => {
	const voceIt = it as Record<string, string>;
	for (const r of RICETTE)
		for (const [chiave, testo] of voci(r)) {
			expect(voceIt[chiave], `${r.cliId}: manca ${chiave}`).toBe(testo);
		}
});

test('una ricetta che non è fra le sei parla con le sue parole, dopo l’inizio della frase di «Collega»', () => {
	const fuori = { ...claude, cliId: 'nuova-cli' } as unknown as TransportRecipe;
	expect(localizzaRicetta(fuori)).toEqual({
		...fuori,
		presentation: { ...fuori.presentation, connect: connectIntero(fuori) }
	});
});
