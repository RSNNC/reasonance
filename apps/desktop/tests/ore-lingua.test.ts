import { afterEach, describe, expect, test } from 'vitest';
import { baseLocale, overwriteGetLocale } from '../src/lib/paraglide/runtime.js';
import { formatta, ora, oraEsatta, quandoPreciso } from '../src/lib/chat/ore';
import { quando } from '../src/lib/shell/progetti';

/**
 * L'ora in due lingue (#383). In inglese «12:27 PM» non va mai a capo fra l'ora e «PM» (lo spazio è quello che non si
 * spezza) e l'ora in fondo alla riga che chiude il blocco ha il suo posto (dal disegno v1.8.41 non c'è più la colonna delle ore nella
 * conversazione: `aspetto.css` la allarga ancora per la storia); in italiano il testo resta identico a quello che dà
 * `toLocaleTimeString('it')`, carattere per carattere: il disegno è fatto per «10:42».
 */
afterEach(() => overwriteGetLocale(() => baseLocale));

const alle = (h: number, min: number, s = 0) => new Date(2026, 11, 4, h, min, s).getTime();
const NBSP = ' ';

describe('l’ora non va a capo fra le cifre e AM/PM', () => {
	test('in inglese lo spazio fra l’ora e il segno è non separabile, ovunque l’ora compaia', () => {
		overwriteGetLocale(() => 'en');
		expect(ora(alle(12, 27))).toBe(`12:27${NBSP}PM`);
		expect(ora(alle(0, 5))).toBe(`12:05${NBSP}AM`);
		expect(oraEsatta(alle(22, 42, 7))).toBe(`10:42:07${NBSP}PM`);
		// la data intorno all’ora resta com’è (si può spezzare fra le parole), solo l’ora è tenuta insieme
		const preciso = quandoPreciso(alle(12, 38));
		expect(preciso).toMatch(new RegExp(`^Friday, December 4, 2026.* 12:38${NBSP}PM$`));
		expect(preciso.match(/ /g)!.length).toBeGreaterThan(3);
		// «progetti.quando» (oggi, un’ora di dopo): «oggi alle …», e l’ora dentro è tenuta insieme (le parole della frase possono
		// ancora essere italiane finché l’inglese non c’è: conta che l’ora non si spezzi)
		const tessera = quando(alle(9, 3), alle(15, 0));
		expect(tessera).toContain(`09:03${NBSP}AM`);
		expect(tessera).not.toMatch(/\d [AP]M/);
	});

	test('in nessun caso c’è uno spazio comune fra un’ora e AM/PM', () => {
		overwriteGetLocale(() => 'en');
		for (let h = 0; h < 24; h++)
			for (const min of [0, 7, 59]) {
				expect(ora(alle(h, min))).not.toMatch(/\d [AP]M/);
				expect(oraEsatta(alle(h, min, 9))).not.toMatch(/\d [AP]M/);
			}
	});

	test('in italiano il testo è identico a quello della lingua, carattere per carattere', () => {
		overwriteGetLocale(() => 'it');
		const t = alle(10, 42, 7);
		expect(ora(t)).toBe(
			new Date(t).toLocaleTimeString('it', { hour: '2-digit', minute: '2-digit' })
		);
		expect(ora(t)).toBe('10:42');
		expect(oraEsatta(t)).toBe(
			new Date(t).toLocaleTimeString('it', {
				hour: '2-digit',
				minute: '2-digit',
				second: '2-digit'
			})
		);
		expect(oraEsatta(t)).toBe('10:42:07');
		const opz = {
			weekday: 'long',
			day: 'numeric',
			month: 'long',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		} as const;
		expect(quandoPreciso(t)).toBe(new Date(t).toLocaleString('it', opz));
		expect(formatta(t, opz)).not.toContain(NBSP);
	});
});
