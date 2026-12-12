import { describe, expect, it } from 'vitest';
import {
	formeDellEtichetta,
	parteDi,
	scegliForma,
	titoloCorto
} from '../src/lib/chat/titolo-corto';
import { CASI_TITOLO_CORTO } from './titolo-corto-casi';

/**
 * La regola del titolo corto è quella del disegno (`percorso-v1.8.6`, blocco `<titolo-corto>` di `app.js`), portata tal quale:
 * qui si prova che dia gli stessi 62 titoli di `lavoro/P17/titolo-corto-prova.txt` (i 19 casi del giudice, le richieste del
 * percorso, italiano, inglese e altre lingue), e le garanzie che il giudice aveva visto rotte in v1.8.5.
 */
describe('titoloCorto: i 62 casi del disegno', () => {
	it('sono 62, 46 con il titolo e 16 con l’ora sola', () => {
		expect(CASI_TITOLO_CORTO).toHaveLength(62);
		expect(CASI_TITOLO_CORTO.filter((c) => c.atteso).length).toBe(46);
		expect(CASI_TITOLO_CORTO.filter((c) => !c.atteso).length).toBe(16);
	});
	for (const c of CASI_TITOLO_CORTO)
		it(`${c.parte ? `[${c.parte}] ` : ''}${c.richiesta} → ${c.atteso || '(ora sola)'}`, () => {
			expect(titoloCorto(c.richiesta, c.parte)).toBe(c.atteso);
		});

	it('mai un titolo di una parola sola, né con un saluto, un indirizzo o una parola legata in coda, né con i puntini', () => {
		const legate =
			/\s(il|lo|la|i|gli|le|di|del|della|a|al|da|in|con|su|per|e|o|che|the|an|of|to|for|on|with|and|or)$/i;
		for (const c of CASI_TITOLO_CORTO) {
			const t = titoloCorto(c.richiesta, c.parte);
			if (!t) continue;
			if (!c.parte) expect(t.split(/\s+/).length, t).toBeGreaterThanOrEqual(2);
			expect(t).not.toMatch(/^(grazie|ciao|ok|thanks|hi|https?|www)\b/i);
			expect(t).not.toMatch(legate);
			expect(t).not.toMatch(/…|\.\.\./);
		}
	});
});

describe('parteDi, formeDellEtichetta, scegliForma', () => {
	it('la parte indicata, in due parole', () => {
		expect(parteDi(undefined)).toBe('');
		expect(parteDi([])).toBe('');
		expect(parteDi(['il titolo «Benvenuto»'])).toBe('Il titolo');
		expect(parteDi(['il titolo', 'la foto'])).toBe('2 parti');
	});
	it('le forme: il titolo con lo stato, poi lo stato solo; senza titolo lo stato solo', () => {
		expect(formeDellEtichetta('Il titolo', '')).toEqual(['Il titolo']);
		expect(formeDellEtichetta('Il titolo', 'in corso')).toEqual([
			'Il titolo · in corso',
			'in corso'
		]);
		expect(formeDellEtichetta('', 'in corso')).toEqual(['in corso']);
		expect(formeDellEtichetta('', '')).toEqual([]);
	});
	it('la prima forma che sta; mai accorciata; nessuna: l’ora sola', () => {
		const misura = (t: string) => t.length * 5;
		expect(scegliForma(['Il titolo · in corso', 'in corso'], 200, misura)).toBe(
			'Il titolo · in corso'
		);
		expect(scegliForma(['Il titolo · in corso', 'in corso'], 60, misura)).toBe('in corso');
		expect(scegliForma(['Il titolo · in corso', 'in corso'], 20, misura)).toBe('');
		expect(scegliForma([], 200, misura)).toBe('');
	});
});
