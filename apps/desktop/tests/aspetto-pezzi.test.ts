import { test, expect } from 'vitest';
import { createRawSnippet, flushSync } from 'svelte';
import { page, userEvent } from 'vitest/browser';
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

test('il menu: il fuoco entra sulla voce scelta, se no sulla prima che si usa, se no sulla prima; mai su una voce che non si vede (#428/#430 N1)', async () => {
	const apri = async (html: string) => {
		const ancora = document.createElement('button');
		ancora.textContent = 'Dove lavoriamo';
		document.body.append(ancora);
		const s = await render(Menu, {
			aperto: true,
			ancora,
			etichetta: 'Dove lavoriamo',
			ruolo: 'dialog',
			children: createRawSnippet(() => ({ render: () => `<div>${html}</div>` }))
		});
		await expect.poll(() => s.container.contains(document.activeElement)).toBe(true);
		const voce = document.activeElement?.textContent?.trim();
		await s.unmount();
		ancora.remove();
		return voce;
	};
	// il radio scelto sta in un gruppo nascosto (la casa, in una chat): conta la sola voce che si vede, anche spenta
	expect(
		await apri(
			`<div hidden><button class="menu__voce" role="radio" aria-checked="true">Una cartella nuova</button></div><button class="menu__voce" aria-disabled="true">Mostra nella cartella</button>`
		)
	).toBe('Mostra nella cartella');
	// la voce scelta prima di tutte, anche se non è la prima
	expect(
		await apri(
			`<button class="menu__voce" role="radio" aria-checked="false">Uno</button><button class="menu__voce" role="radio" aria-checked="true">Due</button>`
		)
	).toBe('Due');
	// nessuna scelta: la prima che si usa, saltando quella spenta
	expect(
		await apri(
			`<button class="menu__voce" aria-disabled="true">Spenta</button><button class="menu__voce">Usabile</button>`
		)
	).toBe('Usabile');
	// tutte spente: la prima, che si legge col suo perché
	expect(
		await apri(
			`<button class="menu__voce" aria-disabled="true">Prima</button><button class="menu__voce" aria-disabled="true">Seconda</button>`
		)
	).toBe('Prima');
});

test('il menu nasce dal bordo sinistro del comando; se uscirebbe dalla finestra si allinea al suo bordo destro (#430)', async () => {
	await page.viewport(1280, 800); // al telefono il menu è il foglio dal basso
	const ancora = document.createElement('button');
	ancora.textContent = '…';
	ancora.style.cssText = 'position: fixed; top: 40px; right: 16px; width: 32px; height: 32px;';
	document.body.append(ancora);
	const s = await render(Menu, {
		aperto: true,
		ancora,
		etichetta: 'Altro sulla pagina',
		ruolo: 'dialog',
		variante: 'comandi',
		children: createRawSnippet(() => ({
			render: () =>
				`<div><button class="menu__voce">Ricarica la pagina</button><button class="menu__voce">Spegni il sito</button></div>`
		}))
	});
	const m = s.container.querySelector<HTMLElement>('.menu')!;
	expect(m.classList.contains('menu--comandi')).toBe(true);
	await expect
		.poll(() => Math.round(m.getBoundingClientRect().right))
		.toBe(Math.round(ancora.getBoundingClientRect().right));
	expect(m.getBoundingClientRect().right).toBeLessThanOrEqual(innerWidth);
	// il comando a sinistra: il menu parte dal suo bordo sinistro, come sempre
	ancora.style.cssText = 'position: fixed; top: 40px; left: 24px; width: 32px; height: 32px;';
	await s.rerender({ aperto: false });
	await s.rerender({ aperto: true });
	await expect
		.poll(() =>
			Math.round(s.container.querySelector<HTMLElement>('.menu')!.getBoundingClientRect().left)
		)
		.toBe(24);
	await s.unmount();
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
