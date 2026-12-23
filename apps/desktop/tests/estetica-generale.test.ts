import { afterEach, describe, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { baseLocale, overwriteGetLocale } from '../src/lib/paraglide/runtime.js';
import { ora } from '../src/lib/chat/ore';
import { oraDelLimite, spiegaErrore, classificaErrore } from '../src/lib/chat/lavoro';
import { quando } from '../src/lib/shell/progetti';
import { arriva, dimenticaLeScene, primaVolta, ritardoDi } from '../src/lib/aspetto/arrivo';
import { passoVia } from '../src/lib/aspetto/transizioni';

/**
 * Le correzioni della revisione estetica del 07/12/2026 che si provano senza l'app intera: le date come le scrive il percorso
 * (giudizio a P11), il limite d'uso con l'ora (b3), l'arrivo di ciò che nasce adesso (b1, a P1), l'uscita del passo (b15).
 * Ognuna cade sulla copia di prima (`main` 41c93e4): lì le date erano «28 nov» e «sab», il limite non diceva l'abbonamento né
 * l'ora, e non c'era nessun arrivo.
 */
afterEach(() => overwriteGetLocale(() => baseLocale));

const giorno = (anno: number, mese: number, g: number, h = 12, min = 0) =>
	new Date(anno, mese, g, h, min).getTime();

describe('le date, per intero (a P11)', () => {
	const adesso = giorno(2026, 11, 7, 15, 0); // lunedì 7 dicembre 2026, le 15:00
	test('oggi: «oggi alle …»; nell’ultima ora: «ora»; ieri: «ieri»', () => {
		expect(quando(giorno(2026, 11, 7, 11, 5), adesso)).toBe(
			`oggi alle ${ora(giorno(2026, 11, 7, 11, 5))}`
		);
		expect(quando(giorno(2026, 11, 7, 14, 30), adesso)).toBe('ora');
		expect(quando(giorno(2026, 11, 6, 20, 0), adesso)).toBe('ieri');
	});
	test('negli ultimi sei giorni il giorno della settimana per intero, poi il giorno e il mese per intero', () => {
		const t3 = giorno(2026, 11, 4); // venerdì
		expect(quando(t3, adesso)).toBe('venerdì');
		expect(quando(t3, adesso)).not.toMatch(/^ven\.?$/);
		const nov = quando(giorno(2026, 10, 22), adesso);
		expect(nov).toBe('22 novembre');
		expect(nov).not.toMatch(/nov\b/);
	});
});

describe('il limite d’uso (b3)', () => {
	// il limite finisce oggi alle 18:30; adesso sono le 15:00 dello stesso giorno (fuso del dispositivo: come l'app)
	const finisce = giorno(2026, 11, 7, 18, 30);
	const adesso = giorno(2026, 11, 7, 15, 0);
	const riga = `Claude AI usage limit reached|${finisce / 1000}`;
	test('l’ora si legge dalla riga della CLI, se c’è', () => {
		// #354: le parole della misura, «alle 18:30» (con la preposizione e lo spazio che non va a capo)
		expect(oraDelLimite(riga, adesso)).toBe(`alle\u00a0${ora(finisce)}`);
		expect(oraDelLimite('Claude AI usage limit reached', adesso)).toBeNull();
		expect(oraDelLimite('429 Too Many Requests', adesso)).toBeNull();
	});
	test('un codice HTTP dentro l’ora del limite non cambia la specie dell’errore (CI della 2.2.0)', () => {
		// 1797552900 contiene «529» (sovraccarico), 1797429000 «429», 1797401000 «401» (accesso): resta il limite
		for (const t of [1797552900, 1797429000, 1797401000])
			expect(classificaErrore(`Claude AI usage limit reached|${t}`)).toBe('limite');
		// i codici a sé si riconoscono come prima
		expect(classificaErrore('API Error: 529 Overloaded')).toBe('sovraccarico');
		expect(classificaErrore('Error 529')).toBe('sovraccarico');
		expect(classificaErrore('429 Too Many Requests')).toBe('limite');
		expect(classificaErrore('HTTP 401')).toBe('accesso');
		expect(classificaErrore('request id 815290: something')).toBe('altro');
	});
	test('la frase dice l’abbonamento e, con l’ora, quando torna; senza l’ora non la inventa', () => {
		expect(classificaErrore(riga)).toBe('limite');
		const con = spiegaErrore(riga, 'Claude', undefined, adesso);
		expect(con).toContain('Hai raggiunto il limite del tuo abbonamento con Claude.');
		expect(con).toContain(`Torna disponibile alle\u00a0${ora(finisce)}.`);
		expect(con).toContain('continuare questa chat con un’altra AI');
		const senza = spiegaErrore('429 Too Many Requests', 'Claude', undefined, adesso);
		expect(senza).toContain('Hai raggiunto il limite del tuo abbonamento con Claude.');
		expect(senza).not.toContain('Torna disponibile');
		const conto = spiegaErrore(riga, 'Claude', 'lavoro@studio.it', adesso);
		expect(conto).toContain('limite dell’account lavoro@studio.it'.replace('’', "'"));
		expect(conto).toContain('Torna disponibile alle');
	});
	// secondo sguardo, b N3: «Torna disponibile alle 19:26» con un'ora già passata, o di un altro giorno, inganna
	test('l’ora sola non si scrive se è già passata oggi, né se il limite finisce un altro giorno', () => {
		const passata = `Claude AI usage limit reached|${giorno(2026, 11, 7, 9, 0) / 1000}`;
		expect(oraDelLimite(passata, adesso)).toBeNull();
		expect(spiegaErrore(passata, 'Claude', undefined, adesso)).not.toContain('Torna disponibile');
		const domani = `Claude AI usage limit reached|${giorno(2026, 11, 8, 9, 0) / 1000}`;
		const settimana = `Claude AI usage limit reached|${giorno(2026, 11, 12, 18, 30) / 1000}`;
		for (const r of [domani, settimana]) {
			expect(oraDelLimite(r, adesso)).toBeNull();
			const frase = spiegaErrore(r, 'Claude', undefined, adesso);
			expect(frase).toContain('Hai raggiunto il limite del tuo abbonamento con Claude.');
			expect(frase).not.toContain('Torna disponibile');
			expect(frase).toContain('continuare questa chat con un’altra AI');
		}
		// la stessa regola con l'account
		expect(spiegaErrore(domani, 'Claude', 'lavoro@studio.it', adesso)).not.toContain(
			'Torna disponibile'
		);
		// un limite di ieri (una chat riletta il giorno dopo) non dà un'ora
		expect(oraDelLimite(riga, giorno(2026, 11, 8, 9, 0))).toBeNull();
	});
});

describe('l’arrivo (b1, a P1)', () => {
	const token = (el: HTMLElement) => {
		el.style.setProperty('--t-entrata', '500ms');
		el.style.setProperty('--t-uscita', '300ms');
		el.style.setProperty('--t-scatto', '60ms');
		el.style.setProperty('--spostamento-entrata', '8px');
		el.style.setProperty('--curva-entrata', 'cubic-bezier(0.22, 1, 0.36, 1)');
		el.style.setProperty('--t-dissolvenza', '400ms');
		el.style.setProperty('--curva-dissolvenza', 'ease');
	};
	const nodo = () => {
		document.documentElement.removeAttribute('data-movimento');
		const el = document.createElement('div');
		el.textContent = 'un turno';
		document.body.append(el);
		token(el);
		return el;
	};
	test('ciò che nasce adesso sale e sfuma, e lo fa con due animazioni; ciò che c’era già no (#434)', () => {
		const nuovo = nodo();
		arriva(nuovo, true);
		const a = nuovo.getAnimations();
		// lo spostamento e l'opacità sono due animazioni (la regola di `anima()` e di `entra()`): prima era una sola, nella curva d'entrata,
		// e ogni punto passava in 120 ms invece di 166 (il giudizio dell'app, #434)
		expect(a).toHaveLength(2);
		const kf = (x: Animation) => (x.effect as KeyframeEffect).getKeyframes();
		const sposta = a.find((x) => kf(x).some((k) => k.transform !== undefined))!;
		const sfuma = a.find((x) => kf(x).some((k) => k.opacity !== undefined))!;
		// lo spostamento: --t-entrata con --curva-entrata, e non tocca l'opacità
		const ts = sposta.effect!.getTiming();
		expect(ts.duration).toBe(500);
		expect(ts.fill).toBe('backwards');
		expect(ts.easing).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
		expect(String(kf(sposta)[0]!.transform)).toContain('translateY(8px)');
		expect(kf(sposta)[0]!.opacity).toBeUndefined();
		// l'opacità: max(0,8 × la durata, --t-dissolvenza) con --curva-dissolvenza, più piana dello spostamento
		const to = sfuma.effect!.getTiming();
		expect(to.duration).toBe(400);
		expect(to.fill).toBe('backwards');
		expect(to.easing).toBe('ease');
		expect(kf(sfuma)[0]!.opacity).toBe('0');
		expect(kf(sfuma)[0]!.transform).toBeUndefined();
		const vecchio = nodo();
		arriva(vecchio, { quando: false });
		expect(vecchio.getAnimations()).toHaveLength(0);
	});
	test('l’esito aspetta l’uscita del passo; a scatti si sfalsa', () => {
		const el = nodo();
		arriva(el, { dopo: 'uscita' });
		// tutte e due le animazioni aspettano la stessa uscita
		expect(el.getAnimations().map((x) => x.effect!.getTiming().delay)).toEqual([300, 300]);
		expect(ritardoDi(el, 3)).toBe(180);
		expect(ritardoDi(el, undefined)).toBe(0);
	});
	test('una scena arriva una volta sola per apertura dell’app', () => {
		dimenticaLeScene();
		expect(primaVolta('benvenuto')).toBe(true);
		expect(primaVolta('benvenuto')).toBe(false);
		expect(primaVolta('casa')).toBe(true);
		dimenticaLeScene();
		expect(primaVolta('benvenuto')).toBe(true);
	});
});

describe('l’uscita del passo (b15)', () => {
	test('sfuma in --t-uscita al suo posto, senza cambiare altezza; un errore non aspetta', () => {
		const el = document.createElement('div');
		el.style.setProperty('--t-uscita', '300ms');
		el.style.setProperty('--curva-sfuma-via', 'linear');
		el.style.height = '60px';
		document.body.append(el);
		const t = passoVia(el);
		expect(t.duration).toBe(300);
		const meta = String(t.css!(0.5, 0.5));
		expect(meta).toContain('opacity: 0.5');
		// secondo sguardo, N2: il passo non si chiude in altezza (il turno saliva e poi ridiscendeva): ciò che nasce dopo
		// prende il suo posto a passo finito
		expect(meta).not.toContain('height');
		expect(meta).not.toContain('margin');
		expect(passoVia(el, { subito: true }).duration).toBe(0);
	});
	test('un pezzo che arriva ha `data-arriva` finché sale, e poi no (i comandi del turno restano fuori dal disegno)', async () => {
		const el = document.createElement('div');
		el.style.setProperty('--t-entrata', '60ms');
		el.style.setProperty('--t-dissolvenza', '200ms'); // più lunga dello spostamento: `data-arriva` dura quanto la più lunga
		el.style.setProperty('--spostamento-entrata', '8px');
		el.style.setProperty('--curva-entrata', 'linear');
		document.body.append(el);
		arriva(el, true);
		expect(el.hasAttribute('data-arriva')).toBe(true);
		await new Promise((r) => setTimeout(r, 120));
		expect(el.hasAttribute('data-arriva'), 'lo spostamento è finito, l’opacità no').toBe(true);
		await new Promise((r) => setTimeout(r, 300));
		expect(el.hasAttribute('data-arriva')).toBe(false);
		// senza arrivo (una chat riaperta) nessun segno
		const fermo = document.createElement('div');
		document.body.append(fermo);
		arriva(fermo, false);
		expect(fermo.hasAttribute('data-arriva')).toBe(false);
	});
	test('il fuoco da tastiera fa arrivare subito il pezzo; quello del clic no (#438)', async () => {
		const pezzo = () => {
			const el = document.createElement('div');
			el.style.setProperty('--t-entrata', '60000ms');
			el.style.setProperty('--spostamento-entrata', '8px');
			el.innerHTML = '<button type="button">Copia</button>';
			document.body.append(el);
			arriva(el, true);
			return el;
		};
		// col clic il pezzo resta com'è: niente salti fra la pressione e il rilascio
		const cliccato = pezzo();
		await userEvent.click(cliccato.querySelector('button')!);
		expect(cliccato.hasAttribute('data-arriva')).toBe(true);
		expect(cliccato.getAnimations().length).toBeGreaterThan(0);
		// col Tab, ciò che è tagliato si mostra: l'arrivo finisce
		const conTab = pezzo();
		(document.activeElement as HTMLElement | null)?.blur();
		cliccato.remove();
		await userEvent.tab();
		expect(document.activeElement?.closest('div')).toBe(conTab);
		expect(conTab.hasAttribute('data-arriva')).toBe(false);
		expect(conTab.getAnimations().length).toBe(0);
		conTab.remove();
	});
});
