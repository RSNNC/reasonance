import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';

/**
 * I controlli della skill del design system (`design-system-generator`, `scripts/*-qa.mjs`) che nel porting si lanciavano a
 * mano sul catalogo, qui sull'app: gli stessi tre ragionamenti, dentro `pnpm collauda` (Playwright), in ogni luogo dei
 * `luoghi*.spec.ts`. Ognuno dà indizi da guardare nel contesto, non un verdetto sul gusto; quelli già visti e giudicati
 * stanno in `controlli-skill-noti.json`, con la loro ragione, e solo uno NUOVO fa cadere la prova.
 *
 *  - **pulsanti finti** (`pulsanti-finti-qa.mjs`, presidi §4): ciò che sembra un pulsante lo è. L'aspetto (bordo tutto intorno
 *    o fondo pieno, angoli, colori) si ricava dai pulsanti veri della pagina; una scritta con lo stesso aspetto che non si
 *    tocca e non contiene niente da toccare richiede revisione.
 *  - **transizioni cancellate** (`transizioni-qa.mjs`, presidi §3): una transizione nuova si aggiunge, non sostituisce. Si
 *    leggono le transizioni di ogni elemento; si tolgono (per la prova, poi si rimettono) le regole che danno una transizione
 *    di una proprietà sola; se un elemento ne ritrova una che prima non c'era, quella regola l'aveva cancellata.
 *  - **link spenti** (`link-spenti-qa.mjs`, presidi §4): un link dentro una frase si vede come link (sottolineato o di un altro
 *    colore). Le righe che sono tutte un link (menu, indice) non contano.
 *
 * Del catalogo della skill restano fuori `esame-impaginazione.mjs` e `soglie.mjs` (le larghezze in cui cambia l'impaginazione):
 * per l'app ci sono i luoghi alle quattro misure del percorso, il testo al 200% e le prove della forma stretta; e le larghezze
 * intermedie restano non dichiarate coperte (porting, `funzione-com-era.md`).
 */

export interface IndiziDelDisegno {
	/** Da quanti aspetti di pulsante vero ha imparato il controllo dei pulsanti finti: zero = in questo stato non ha potuto dire niente. */
	aspettiDiPulsante: number;
	pulsantiFinti: string[];
	transizioniCancellate: string[];
	linkSpenti: string[];
}

/** Gli indizi di questo stato della pagina. Non cambia niente: le regole tolte per la prova tornano al loro posto. */
export async function controlliDellaSkill(page: Page): Promise<IndiziDelDisegno> {
	return page.evaluate(() => {
		// ───────────────────────── pulsanti finti ─────────────────────────
		const tocca =
			'a, button, [role=button], [role=radio], [role=tab], [role=menuitem], [role=option], [role=switch], [role=checkbox], label, summary, input, select, textarea, [tabindex], [onclick]';
		const trasparente = (v: string) => v === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(v);
		const aspetto = (el: Element) => {
			const q = el.getBoundingClientRect();
			// un ::before o ::after conta solo se copre quasi tutto l'elemento (un pallino o una barretta non sono il fondo)
			const copre = (s: CSSStyleDeclaration) =>
				parseFloat(s.width) >= q.width * 0.8 && parseFloat(s.height) >= q.height * 0.8;
			const strati = [
				getComputedStyle(el),
				getComputedStyle(el, '::before'),
				getComputedStyle(el, '::after')
			].filter((s, k) => !k || (s.content && s.content !== 'none' && copre(s)));
			const lati = ['Top', 'Right', 'Bottom', 'Left'] as const;
			const bordoTutto = (s: CSSStyleDeclaration) =>
				lati.every((k) => parseFloat(s[`border${k}Width`]) >= 1 && s[`border${k}Style`] !== 'none');
			const ha = (s: CSSStyleDeclaration) => !trasparente(s.backgroundColor) || bordoTutto(s);
			const s = strati.find(ha) || strati[0]!;
			const bordo = bordoTutto(s);
			const fondo = trasparente(s.backgroundColor) ? '' : s.backgroundColor;
			return {
				bordo,
				colore: bordo ? s.borderTopColor : '',
				fondo,
				pillola: parseFloat(s.borderTopLeftRadius) >= q.height / 2 - 1,
				q
			};
		};
		const chiave = (a: ReturnType<typeof aspetto>) =>
			`${a.bordo ? 'bordo ' + a.colore : ''}|${a.fondo}|${a.pillola}`;
		// i pulsanti veri: solo quelli con un aspetto proprio (un bordo o un fondo), non i link nel testo
		const veri = new Set(
			[...document.querySelectorAll('button, [role=button], a')]
				.filter((el) => el.getClientRects().length)
				.map(aspetto)
				.filter((a) => (a.bordo || a.fondo) && a.q.height <= 72 && a.q.width > a.q.height * 1.2)
				.map(chiave)
		);
		const pulsantiFinti = [...document.querySelectorAll('body *')]
			.filter((el) => {
				if (!el.getClientRects().length || el.closest(tocca) || el.querySelector(tocca))
					return false;
				const testo = (el.textContent ?? '').trim();
				if (!testo || testo.length >= 40) return false;
				const a = aspetto(el);
				if (a.q.height > 56 || a.q.width <= a.q.height * 1.6) return false;
				return veri.has(chiave(a)) && (a.bordo || a.fondo);
			})
			.map(
				(el) =>
					`${el.tagName.toLowerCase()}.${(el.getAttribute('class') || '').split(' ').join('.')} «${(el.textContent ?? '').trim().slice(0, 30)}»`
			);

		// ───────────────────────── link spenti ─────────────────────────
		const linkSpenti = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')]
			.filter((a) => {
				if (
					!a.getClientRects().length ||
					/\bpill\b/.test(a.className) ||
					getComputedStyle(a).display !== 'inline'
				)
					return false;
				const blocco = a.parentElement?.closest('p, li, dd, td, figcaption, blockquote, label');
				if (!blocco || blocco.closest('nav, header, [role=navigation]')) return false;
				const riquadro = (() => {
					let e = a.parentElement!;
					while (e !== blocco && getComputedStyle(e).display === 'inline') e = e.parentElement!;
					return e;
				})();
				const scorre = (n: Node) => {
					for (let e = n.parentElement; e && e !== riquadro; e = e.parentElement)
						if (getComputedStyle(e).display !== 'inline') return false;
					return true;
				};
				const w = document.createTreeWalker(riquadro, NodeFilter.SHOW_TEXT);
				let resto = '';
				for (let n: Node | null; (n = w.nextNode());)
					if (!a.contains(n) && scorre(n)) resto += n.textContent;
				if (resto.replace(/\s+/g, ' ').trim().length < 3) return false;
				const s = getComputedStyle(a);
				const q = getComputedStyle(riquadro);
				return !s.textDecorationLine.includes('underline') && s.color === q.color;
			})
			.map(
				(a) =>
					`«${(a.textContent ?? '').trim().slice(0, 40)}» in ${a.parentElement?.closest('[class]')?.className.split(' ')[0] ?? a.parentElement?.tagName.toLowerCase()}`
			);

		// ───────────────────────── transizioni cancellate ─────────────────────────
		type Letto = [string, string, string];
		const leggi = (): Letto[] =>
			[...document.querySelectorAll('body *')].map((el) => {
				const s = getComputedStyle(el);
				return [
					`${el.tagName.toLowerCase()}.${(el.getAttribute('class') || '').split(' ')[0]}`,
					s.transitionProperty,
					s.transitionDuration
				];
			});
		const con = leggi();
		// le regole di una transizione sola si tolgono per la prova; ognuna si ricorda per rimetterla dov'era
		type Owner = CSSStyleSheet | CSSGroupingRule;
		const tolte: { owner: Owner; indice: number; testo: string }[] = [];
		const via = (lista: CSSRuleList, owner: Owner): void => {
			for (let i = lista.length - 1; i >= 0; i--) {
				const r = lista[i] as CSSRule & { cssRules?: CSSRuleList; style?: CSSStyleDeclaration };
				if (r.cssRules && !r.style) via(r.cssRules, r as unknown as CSSGroupingRule);
				else if (r.style) {
					const t = r.style.transition || r.style.transitionProperty || '';
					if (t && !t.includes(',') && !/^all\b/.test(t)) {
						tolte.push({ owner, indice: i, testo: r.cssText });
						owner.deleteRule(i);
					}
				}
			}
		};
		for (const sh of document.styleSheets) {
			try {
				via(sh.cssRules, sh);
			} catch {
				/* un foglio di un'altra origine non si legge */
			}
		}
		const senza = leggi();
		// tutto torna com'era, dall'ultima regola tolta alla prima
		for (const t of tolte.reverse()) {
			try {
				t.owner.insertRule(t.testo, t.indice);
			} catch {
				/* la regola non rientra: la prova di dopo se ne accorge */
			}
		}
		const transizioniCancellate = [
			...new Set(
				senza
					.map(([n, prop, dur], i) => [n, prop, dur, con[i]] as const)
					.filter(
						([, prop, dur, k]) =>
							k &&
							/[1-9]/.test(dur) &&
							prop !== 'all' &&
							!prop.split(', ').every((x) => k[1].includes(x))
					)
					.map(
						([n, prop, , k]) => `${n}: aveva «${prop}», una regola l'ha sostituita con «${k![1]}»`
					)
			)
		].slice(0, 8);

		return { aspettiDiPulsante: veri.size, pulsantiFinti, transizioniCancellate, linkSpenti };
	});
}

/**
 * Gli indizi già visti e giudicati, con la loro ragione (`controlli-skill-noti.json`): `{ "<luogo> <misura>": { "<indizio>": "<perché va bene>" } }`.
 * Un indizio NUOVO — che lì non c'è — è ciò che fa cadere la prova. Il file è un elenco di cose guardate, non un modo di
 * tacere: ogni riga dice perché.
 */
const NOTI = JSON.parse(
	readFileSync(resolve(import.meta.dirname, 'controlli-skill-noti.json'), 'utf8')
) as Record<string, Record<string, string>>;

/** Gli indizi di questo luogo che il file dei noti non conosce, con il tipo davanti: `pulsante finto: …`. */
export function nonNoti(luogo: string, misura: string, indizi: IndiziDelDisegno): string[] {
	const noti = NOTI[`${luogo} ${misura}`] ?? {};
	const tutti = [
		...indizi.pulsantiFinti.map((x) => `pulsante finto: ${x}`),
		...indizi.transizioniCancellate.map((x) => `transizione cancellata: ${x}`),
		...indizi.linkSpenti.map((x) => `link spento: ${x}`)
	];
	return tutti.filter((x) => !(x in noti));
}

/**
 * In un luogo, i controlli: nessun indizio nuovo. Di giorno e alle due misure della skill (il computer e il telefono). Con
 * `E2E_CONTROLLI_ELENCO=<file>` non si ferma: scrive una riga per luogo, per fare l'elenco dei casi da giudicare.
 */
export async function controllaIlDisegno(
	page: Page,
	luogo: string,
	tema: string,
	misura: string
): Promise<void> {
	if (tema !== 'giorno' || (misura !== '1440x900' && misura !== '390x844')) return;
	const indizi = await controlliDellaSkill(page);
	const nuovi = nonNoti(luogo, misura, indizi);
	if (process.env.E2E_CONTROLLI_ELENCO)
		appendFileSync(
			process.env.E2E_CONTROLLI_ELENCO,
			`${JSON.stringify({ luogo, misura, aspetti: indizi.aspettiDiPulsante, nuovi })}\n`
		);
	else expect(nuovi, `${luogo} a ${misura}: i controlli del design system`).toEqual([]);
}
