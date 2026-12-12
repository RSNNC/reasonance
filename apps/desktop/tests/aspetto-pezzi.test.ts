import { test, expect } from 'vitest';
import { createRawSnippet, flushSync } from 'svelte';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import Icona from '../src/lib/aspetto/Icona.svelte';
import Comando from '../src/lib/aspetto/Comando.svelte';
import Interruttore from '../src/lib/aspetto/Interruttore.svelte';
import Segmenti from '../src/lib/aspetto/Segmenti.svelte';
import Menu from '../src/lib/aspetto/Menu.svelte';
import Conferma from '../src/lib/aspetto/Conferma.svelte';
import Annunciatore from '../src/lib/aspetto/Annunciatore.svelte';
import { ICONE, SIMBOLI } from '../src/lib/aspetto/icone';
import { annuncia } from '../src/lib/annunci.svelte';

// I pezzi comuni del design system (porting, passo 1): le classi dei fogli, i ruoli, la tastiera, il fuoco. Sono i pezzi
// delle schermate (dal passo 2; l'interfaccia di base è uscita al passo 6).

const testo = (t: string) => createRawSnippet(() => ({ render: () => `<span>${t}</span>` }));

test('le icone: tutte e sole quelle del foglio, disegnate col loro simbolo e nascoste al lettore', async () => {
	expect([...SIMBOLI.keys()].sort()).toEqual([...ICONE].sort());
	const s = await render(Icona, { nome: 'graffetta' });
	const svg = s.container.querySelector('svg')!;
	expect(svg.getAttribute('class')).toBe('icona');
	expect(svg.getAttribute('aria-hidden')).toBe('true');
	expect(svg.querySelector('path')).not.toBeNull();
	expect(svg.getBoundingClientRect().width).toBeCloseTo(16, 0); // --icona: 1rem
	const g = await render(Icona, { nome: 'chiudi', grande: true, etichetta: 'Chiudi' });
	const svg2 = g.container.querySelector('svg')!;
	expect(svg2.getAttribute('class')).toBe('icona-grande');
	expect(svg2.getAttribute('role')).toBe('img');
});

test('il comando: le varianti sono le classi del foglio; con la sola icona è il quadrato col nome', async () => {
	const p = await render(Comando, { variante: 'primario', children: testo('Crea e comincia') });
	const b = p.container.querySelector('button')!;
	expect(b.className).toBe('comando comando--primario');
	expect(getComputedStyle(b).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
	const i = await render(Comando, { icona: 'chiudi', nome: 'Chiudi', variante: 'discreto' });
	const q = i.container.querySelector('button')!;
	expect(q.className).toBe('comando comando--discreto comando--icona');
	expect(q.getAttribute('aria-label')).toBe('Chiudi');
	const c = await render(Comando, {
		premuto: true,
		inCorso: true,
		children: testo('Indica una parte')
	});
	const r = c.container.querySelector('button')!;
	expect(r.getAttribute('aria-pressed')).toBe('true');
	expect(r.getAttribute('aria-busy')).toBe('true');
	await expectNoA11yViolations(c.container);
});

test('l’interruttore: un pulsante col ruolo di interruttore, aria-checked cambia al clic', async () => {
	let ultimo: boolean | undefined;
	const s = await render(Interruttore, {
		nome: 'Più contrasto',
		onCambia: (v: boolean) => (ultimo = v)
	});
	const sw = s.getByRole('switch', { name: 'Più contrasto' });
	await expect.element(sw).toHaveAttribute('aria-checked', 'false');
	await sw.click();
	await expect.element(sw).toHaveAttribute('aria-checked', 'true');
	expect(ultimo).toBe(true);
	await expectNoA11yViolations(s.container);
});

test('i segmenti: un solo posto nel giro del Tab, le frecce scelgono', async () => {
	let scelto = '';
	const s = await render(Segmenti, {
		etichetta: 'Tema',
		opzioni: [
			{ valore: 'notte', nome: 'Notte' },
			{ valore: 'giorno', nome: 'Giorno' },
			{ valore: 'sistema', nome: 'Come il computer' }
		],
		scelto: 'giorno',
		onScegli: (v: string) => (scelto = v)
	});
	const radio = [...s.container.querySelectorAll<HTMLElement>('[role="radio"]')];
	expect(radio.map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
	radio[1]!.focus();
	await userEvent.keyboard('{ArrowRight}');
	expect(scelto).toBe('sistema');
	expect(document.activeElement).toBe(radio[2]);
	await expectNoA11yViolations(s.container);
});

test('il menu: si apre accanto al comando col fuoco sulla prima voce; Esc lo chiude e il fuoco torna al comando', async () => {
	const ancora = document.createElement('button');
	ancora.textContent = 'Chi lavora con te';
	document.body.append(ancora);
	const voci = createRawSnippet(() => ({
		render: () =>
			`<div><button class="menu__voce" role="menuitem">Claude</button><button class="menu__voce" role="menuitem">Codex</button></div>`
	}));
	const s = await render(Menu, {
		aperto: true,
		ancora,
		etichetta: 'Chi lavora con te',
		children: voci
	});
	const m = s.container.querySelector<HTMLElement>('.menu')!;
	await expect.poll(() => document.activeElement?.textContent).toBe('Claude');
	await userEvent.keyboard('{ArrowDown}');
	expect(document.activeElement?.textContent).toBe('Codex');
	await userEvent.keyboard('{Escape}');
	await expect.poll(() => s.container.querySelector('.menu')).toBeNull();
	expect(document.activeElement).toBe(ancora);
	expect(m.getAttribute('role')).toBe('menu');
	ancora.remove();
});

test('la conferma: un <dialog> modale col titolo; Esc la chiude e lo dice', async () => {
	let motivo = '';
	const s = await render(Conferma, {
		aperta: true,
		titolo: createRawSnippet(() => ({ render: () => '<span>Come chiamo la cartella?</span>' })),
		comandi: createRawSnippet(() => ({ render: () => '<button class="comando">Annulla</button>' })),
		onchiudi: (m: string) => (motivo = m)
	});
	const d = s.container.querySelector('dialog')!;
	expect(d.open).toBe(true);
	expect(d.className).toContain('conferma');
	await expect.element(s.getByRole('dialog', { name: 'Come chiamo la cartella?' })).toBeVisible();
	await userEvent.keyboard('{Escape}');
	await expect.poll(() => d.open).toBe(false);
	expect(motivo).toBe('esc');
	// chiusa non si vede e non prende i clic (la regola del disegno la mette in griglia, sempre)
	expect(getComputedStyle(d).display).toBe('none');
});

test('l’annunciatore: c’è sempre, dice la frase e poi la toglie', async () => {
	const s = await render(Annunciatore);
	const regione = s.container.querySelector('[data-annunciatore]')!;
	expect(regione.getAttribute('aria-live')).toBe('polite');
	annuncia('Fatto. 2 azioni, 1 file cambiato.', 50);
	flushSync();
	expect(regione.textContent).toContain('Fatto. 2 azioni, 1 file cambiato.');
	await expect.poll(() => regione.textContent?.trim()).toBe('');
});
