import { test, expect, beforeAll, beforeEach } from 'vitest';
import { userEvent } from 'vitest/browser';
import { previewBridgeSource, PREVIEW_CMD, readPreviewTheme } from '../src/lib/preview';

/**
 * Il bridge dell'anteprima ESEGUITO DAVVERO nella pagina (qui i test girano in chromium vero, non in jsdom): è l'unico
 * modo per misurare dove finisce la cornice sulla parte indicata, di che colore è e se allarga la pagina.
 *
 * Revisione estetica del 07/12/2026 (c P1, bloccante): scelta una parte, dentro il sito compariva un fumetto «Commento» con un
 * campo suo (due posti per scrivere la stessa cosa) e la pagina scorreva di lato. Il percorso (`#indica`) ha solo la cornice
 * piena nell'accento con il nome della parte in una linguetta; la domanda si scrive nel campo dell'app. Il file si chiama
 * ancora `preview-pin`: prima di questa correzione provava il fumetto, il suo cavo e il suo trascinamento.
 */

const CMD = PREVIEW_CMD;

/** Aspetta un giro di event-loop: il bridge lavora su listener, non su promesse. */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const cornici = (): HTMLElement[] => [
	...document.querySelectorAll<HTMLElement>('[data-reasonance-cornici] .rzp-cornice')
];

beforeAll(() => {
	// La pagina di prova ignora il puntatore vero (#409). `el.click()` e `dispatchEvent`, con cui si prova il bridge, hanno
	// `isTrusted` falso e passano; gli eventi del puntatore vero (`isTrusted` vero) si fermano alla finestra, prima dei
	// listener del bridge. Il puntatore vero, nella pagina di vitest, non è di questo file: è uno solo per tutta la pagina, lo
	// muovono i `click()` dei file che girano accanto (ognuno in un suo iframe), e il browser, quando la pagina cambia, manda
	// «mouseover» a ciò che gli sta sotto: nel giro intero, a macchina carica, ne è capitato uno che ha messo una cornice del
	// passaggio in più («la settima non entra»: 7 cornici invece di 6; «uscendo se ne va»: 1 invece di 0). Non basta
	// `pointer-events:none` sulla radice o sulle parti: nel giro intero la prova col puntatore vero ha messo lo stesso la cornice.
	for (const tipo of ['mouseover', 'mouseout', 'click'])
		window.addEventListener(tipo, (e) => e.isTrusted && e.stopImmediatePropagation(), true);
	// Il bridge si installa una volta sola (registra listener globali), come nella pagina vera.
	const s = document.createElement('script');
	s.textContent = previewBridgeSource;
	document.body.appendChild(s);
});

beforeEach(async () => {
	window.postMessage({ source: CMD, type: 'preview:clear' }, '*');
	window.postMessage({ source: CMD, type: 'preview:setMode', mode: 'select' }, '*');
	await tick();
	document.querySelectorAll('[data-test-target]').forEach((e) => e.remove());
});

function bersaglio(tag: string, css: string, testo = 'bersaglio'): HTMLElement {
	const el = document.createElement(tag);
	el.setAttribute('data-test-target', '');
	el.textContent = testo;
	el.style.cssText = `position:absolute;background:#888;${css}`;
	document.body.appendChild(el);
	return el;
}

test('scelta una parte, dentro la pagina non c’è nessun fumetto, nessun campo, nessun «Commento»', async () => {
	const el = bersaglio('div', 'left:20px;top:60px;width:200px;height:40px;');
	el.click();
	await tick();
	expect(document.querySelector('[data-reasonance-pin]')).toBeNull();
	expect(document.querySelector('[data-reasonance-cornici] textarea')).toBeNull();
	expect(document.body.textContent).not.toContain('Commento');
	expect(cornici()).toHaveLength(1);
});

test('la cornice è piena, nell’accento del design system, con il nome della parte in parole', async () => {
	const theme = { ...readPreviewTheme(), accent: 'rgb(0, 128, 0)' };
	window.postMessage({ source: CMD, type: 'preview:theme', theme }, '*');
	await tick();
	const el = bersaglio('h1', 'left:20px;top:60px;width:300px;height:40px;', 'Benvenuto');
	el.click();
	await tick();
	const [c] = cornici();
	expect(c, 'nessuna cornice').toBeDefined();
	const stile = getComputedStyle(c!);
	expect(stile.borderTopStyle).toBe('solid');
	expect(stile.borderTopColor).toBe('rgb(0, 128, 0)');
	// la linguetta: il tipo di parte in parole, con la maiuscola («Il titolo»), mai il tag né il testo
	const nome = c!.querySelector<HTMLElement>('.rzp-nome')!;
	expect(nome.textContent).toBe('Il titolo');
	expect(getComputedStyle(nome).backgroundColor).toBe('rgb(0, 128, 0)');
	// sta addosso alla parte
	const r = el.getBoundingClientRect();
	const rc = c!.getBoundingClientRect();
	expect(Math.abs(rc.left - r.left)).toBeLessThanOrEqual(1);
	expect(Math.abs(rc.top - r.top)).toBeLessThanOrEqual(1);
	expect(Math.abs(rc.width - r.width)).toBeLessThanOrEqual(1);
});

test('al passaggio la parte ha già la sua cornice con il nome; uscendo se ne va', async () => {
	const el = bersaglio('button', 'left:20px;top:60px;width:120px;height:32px;', 'Acquista');
	el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
	await tick();
	expect(cornici()).toHaveLength(1);
	expect(cornici()[0]!.querySelector('.rzp-nome')!.textContent).toBe('Il pulsante');
	expect(getComputedStyle(cornici()[0]!).borderTopStyle, 'al passaggio la cornice è piena').toBe(
		'solid'
	);
	el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
	await tick();
	expect(cornici()).toHaveLength(0);
});

test('niente che allarghi la pagina: una parte larga come la pagina, o di più, non crea lo scorrimento di lato', async () => {
	const prima = document.documentElement.scrollWidth;
	const el = bersaglio('div', 'left:0;top:60px;width:9000px;height:40px;overflow:hidden;');
	// l'elemento largo di suo allarga la pagina; la cornice non deve aggiungere altro
	const conElemento = document.documentElement.scrollWidth;
	el.click();
	await tick();
	expect(document.documentElement.scrollWidth, 'la cornice ha allargato la pagina').toBe(
		conElemento
	);
	expect(conElemento).toBeGreaterThanOrEqual(prima);
	el.remove();
	await tick();
	// una parte che arriva al bordo destro, con la cornice intera: nessuno scorrimento in più
	const vicino = bersaglio(
		'p',
		`left:${document.documentElement.clientWidth - 80}px;top:60px;width:80px;height:24px;`
	);
	const base = document.documentElement.scrollWidth;
	vicino.click();
	await tick();
	expect(document.documentElement.scrollWidth).toBe(base);
	expect(cornici().at(-1)!.getBoundingClientRect().right).toBeLessThanOrEqual(
		document.documentElement.clientWidth + 1
	);
});

test('una parte in cima alla pagina: la linguetta sta dentro la cornice, non fuori dallo schermo', async () => {
	const el = bersaglio('h1', 'left:20px;top:2px;width:300px;height:40px;');
	el.click();
	await tick();
	const c = cornici()[0]!;
	expect(c.hasAttribute('data-dentro')).toBe(true);
	const nome = c.querySelector<HTMLElement>('.rzp-nome')!.getBoundingClientRect();
	expect(nome.top).toBeGreaterThanOrEqual(0);
});

test('la parte tolta dal campo dell’app perde la sua cornice; fino a sei parti insieme', async () => {
	const els = Array.from({ length: 7 }, (_, i) =>
		bersaglio('p', `left:20px;top:${60 + i * 30}px;width:100px;height:20px;`, `parte ${i}`)
	);
	els.forEach((e, i) => e.setAttribute('id', `parte-${i}`));
	for (const e of els) e.click();
	await tick();
	expect(cornici(), 'la settima non entra').toHaveLength(6);
	window.postMessage({ source: CMD, type: 'preview:deselect', selector: '#parte-0' }, '*');
	await tick();
	expect(cornici()).toHaveLength(5);
});

test('fuori da «Indica una parte» le cornici delle scelte non si vedono', async () => {
	const el = bersaglio('div', 'left:20px;top:60px;width:200px;height:40px;');
	el.click();
	await tick();
	expect(cornici()[0]!.style.display).toBe('');
	window.postMessage({ source: CMD, type: 'preview:setMode', mode: 'browse' }, '*');
	await tick();
	expect(cornici()[0]!.style.display).toBe('none');
});

test('la barra di scorrimento della pagina in anteprima è sottile, non la barra grigia del sistema (c P13)', async () => {
	expect(getComputedStyle(document.documentElement).scrollbarWidth).toBe('thin');
});

test('il puntatore vero che passa sulla pagina non mette nessuna cornice al passaggio: la pagina di prova non lo riceve', async () => {
	const el = bersaglio('div', 'left:20px;top:60px;width:200px;height:40px;');
	await userEvent.hover(el, { force: true });
	await tick();
	expect(cornici(), 'il puntatore vero è arrivato alla pagina').toHaveLength(0);
});

/**
 * #428: il fuoco dentro il sito non arriva alla finestra che lo ospita, quindi il ponte dice Esc e Ctrl W / ⌘W. Dentro «Indica
 * una parte» Esc resta `preview:esc` (smettere di indicare); fuori, è `preview:tasto`. Il messaggio dice solo il tasto: mai niente
 * della pagina. I messaggi si leggono sulla finestra che ospita (qui la pagina che esegue i test).
 */
test('il ponte dice Esc e Ctrl W alla pagina che lo ospita, e solo il tasto', async () => {
	const visti: Record<string, unknown>[] = [];
	const ascolta = (e: MessageEvent) => {
		if ((e.data as { source?: string } | null)?.source === 'reasonance-preview-evt')
			visti.push(e.data as Record<string, unknown>);
	};
	window.parent.addEventListener('message', ascolta);
	const tasto = (init: KeyboardEventInit) =>
		document.dispatchEvent(
			new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
		);
	try {
		// dentro «Indica una parte» (beforeEach) Esc smette di indicare: è `preview:esc`, e basta
		tasto({ key: 'Escape' });
		await tick();
		await new Promise((r) => setTimeout(r, 50));
		expect(visti.map((v) => v.type)).toEqual(['preview:esc']);
		visti.length = 0;

		window.postMessage({ source: CMD, type: 'preview:setMode', mode: 'browse' }, '*');
		await tick();
		tasto({ key: 'Escape' });
		tasto({ key: 'w', ctrlKey: true });
		tasto({ key: 'W', metaKey: true });
		// non contano: tasto tenuto, Maiusc, Alt, una «w» sola, scrivere con un metodo di input
		tasto({ key: 'Escape', repeat: true });
		tasto({ key: 'w', ctrlKey: true, repeat: true });
		tasto({ key: 'w', ctrlKey: true, shiftKey: true });
		tasto({ key: 'w', ctrlKey: true, altKey: true });
		tasto({ key: 'w' });
		tasto({ key: 'Escape', isComposing: true });
		await new Promise((r) => setTimeout(r, 50));
		// Esc si dice un giro dopo (#432: si guarda prima se il sito l'ha usato), Ctrl W subito: conta che ci siano, non l'ordine
		expect(visti).toHaveLength(3);
		expect(visti).toEqual(
			expect.arrayContaining([
				{ source: 'reasonance-preview-evt', type: 'preview:tasto', tasto: 'esc' },
				{ source: 'reasonance-preview-evt', type: 'preview:tasto', tasto: 'chiudi' }
			])
		);
		expect(visti.filter((v) => v.tasto === 'chiudi')).toHaveLength(2);
	} finally {
		window.parent.removeEventListener('message', ascolta);
	}
});

/**
 * M5 del giudizio dell'app: Esc dentro il sito non deve chiudere la finestra staccata quando serve al sito. Il ponte dice Esc in bolla,
 * dopo il sito: se il sito l'ha preso (`preventDefault()`) o aveva una finestrella aperta (un `<dialog>`, `aria-modal`), non dice niente.
 */
test('Esc che serve al sito (preventDefault, una finestrella aperta) non arriva a chi ospita la pagina', async () => {
	const visti: Record<string, unknown>[] = [];
	const ascolta = (e: MessageEvent) => {
		if ((e.data as { source?: string } | null)?.source === 'reasonance-preview-evt')
			visti.push(e.data as Record<string, unknown>);
	};
	window.parent.addEventListener('message', ascolta);
	const esc = (alvo: EventTarget = document) =>
		alvo.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
		);
	const attesa = () => new Promise((r) => setTimeout(r, 50));
	try {
		window.postMessage({ source: CMD, type: 'preview:setMode', mode: 'browse' }, '*');
		await tick();

		// 1) il sito prende Esc e dice di averlo preso: non è della finestra
		const suo = (e: KeyboardEvent) => e.key === 'Escape' && e.preventDefault();
		document.addEventListener('keydown', suo);
		esc();
		document.removeEventListener('keydown', suo);
		await attesa();
		expect(visti, 'il sito ha preso Esc con preventDefault').toEqual([]);

		// 2) una finestrella del sito è aperta (un `<dialog>` aperto da `showModal()`: il browser la chiude da sé, senza preventDefault)
		const d = document.createElement('dialog');
		d.setAttribute('data-test-target', '');
		d.textContent = 'una finestrella del sito';
		document.body.appendChild(d);
		d.showModal();
		esc(d);
		d.close();
		await attesa();
		expect(visti, 'una finestrella aperta: Esc serve a lei').toEqual([]);

		// … anche una che il sito disegna da sé (aria-modal)
		const m = document.createElement('div');
		m.setAttribute('data-test-target', '');
		m.setAttribute('aria-modal', 'true');
		document.body.appendChild(m);
		esc();
		m.remove();
		await attesa();
		expect(visti, 'aria-modal: Esc serve a lei').toEqual([]);

		// 3) un sito che ferma la propagazione (una libreria di finestrelle) non lo fa arrivare in bolla
		const ferma = (e: KeyboardEvent) => e.key === 'Escape' && e.stopPropagation();
		document.addEventListener('keydown', ferma);
		esc();
		document.removeEventListener('keydown', ferma);
		await attesa();
		expect(visti, 'propagazione fermata').toEqual([]);

		// 4) un sito che non fa niente con Esc: lo si dice (la finestra staccata riporta la pagina)
		esc();
		await attesa();
		expect(visti).toEqual([
			{ source: 'reasonance-preview-evt', type: 'preview:tasto', tasto: 'esc' }
		]);

		// 5) una finestrella del sito chiusa e nascosta dal CSS (`role="dialog"` con `display: none`, come fanno molte librerie) non
		// tiene Esc per sé: Esc riporta la pagina (giudizio-app-bis N2)
		const nascosta = document.createElement('div');
		nascosta.setAttribute('data-test-target', '');
		nascosta.setAttribute('role', 'dialog');
		nascosta.style.display = 'none';
		nascosta.textContent = 'una finestrella chiusa';
		document.body.appendChild(nascosta);
		esc();
		await attesa();
		expect(visti, 'una finestrella nascosta non conta').toHaveLength(2);

		// 6) #432: un menu del sito chiuso con Esc senza preventDefault e senza una finestrella riconoscibile (una classe, `hidden`,
		// `aria-expanded`, il fuoco che torna al suo pulsante): Esc era suo, la finestra staccata non si chiude
		const bottone = document.createElement('button');
		bottone.setAttribute('data-test-target', '');
		bottone.setAttribute('aria-expanded', 'true');
		const tendina = document.createElement('ul');
		tendina.setAttribute('data-test-target', '');
		tendina.className = 'menu aperto';
		const voce = document.createElement('a');
		voce.href = '#voce';
		voce.textContent = 'una voce';
		tendina.appendChild(voce);
		document.body.append(bottone, tendina);
		voce.focus();
		const chiudeIlMenu = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			tendina.className = 'menu';
			bottone.setAttribute('aria-expanded', 'false');
			bottone.focus();
		};
		document.addEventListener('keydown', chiudeIlMenu);
		esc(voce);
		document.removeEventListener('keydown', chiudeIlMenu);
		await attesa();
		expect(visti, 'il sito ha chiuso il suo menu: Esc era suo').toHaveLength(2);

		// … e anche se il sito cambia la pagina subito dopo il tasto (i gestori che rimandano di un giro)
		const rimanda = (e: KeyboardEvent) =>
			e.key === 'Escape' && queueMicrotask(() => (tendina.hidden = true));
		document.addEventListener('keydown', rimanda);
		esc();
		document.removeEventListener('keydown', rimanda);
		await attesa();
		expect(visti, 'il menu chiuso subito dopo il tasto').toHaveLength(2);

		// un sito il cui testo cambia da sé (un orologio) non tiene Esc per sé
		const orologio = document.createElement('p');
		orologio.setAttribute('data-test-target', '');
		orologio.textContent = '10:41';
		document.body.appendChild(orologio);
		const scorre = (e: KeyboardEvent) =>
			e.key === 'Escape' && (orologio.firstChild!.nodeValue = '10:42');
		document.addEventListener('keydown', scorre);
		esc(document.body);
		document.removeEventListener('keydown', scorre);
		await attesa();
		expect(visti, 'il testo che cambia da sé non conta').toHaveLength(3);
	} finally {
		window.parent.removeEventListener('message', ascolta);
		document.querySelectorAll('[data-test-target]').forEach((e) => e.remove());
	}
});

/**
 * M8: il ponte dice quale pagina del sito è aperta, perché riportando la pagina nel risultato torni quella: dentro `preview:ready`
 * (un caricamento nuovo) e con `preview:dove` quando l'indirizzo cambia senza ricaricare (pushState, replaceState, un'ancora).
 */
test('il ponte dice la pagina aperta: nel «pronta» e, quando l’indirizzo cambia senza ricaricare, in «dove»', async () => {
	// «pronta»: in una pagina nuova (una cornice) il ponte dice il suo indirizzo
	const cornice = document.createElement('iframe');
	// una pagina vera dello stesso server (non `about:blank`, dove la storia non si può scrivere)
	cornice.src = '/src/app.html';
	document.body.appendChild(cornice);
	await new Promise((r) => cornice.addEventListener('load', r, { once: true }));
	const prima: Record<string, unknown>[] = [];
	const ascolta = (e: MessageEvent) => {
		if ((e.data as { source?: string } | null)?.source === 'reasonance-preview-evt')
			prima.push(e.data as Record<string, unknown>);
	};
	window.addEventListener('message', ascolta);
	try {
		const s = cornice.contentDocument!.createElement('script');
		s.textContent = previewBridgeSource;
		cornice.contentDocument!.body.appendChild(s);
		await new Promise((r) => setTimeout(r, 100));
		const pronta = prima.find((v) => v.type === 'preview:ready');
		expect(pronta, 'la cornice ha detto «pronta»').toBeDefined();
		expect(pronta!.href).toBe(cornice.contentWindow!.location.href);

		// «dove»: pushState, replaceState, un'ancora e i tasti indietro e avanti
		prima.length = 0;
		const w = cornice.contentWindow!;
		const base = w.location.href.split('#')[0]!;
		w.history.pushState({}, '', '#uno');
		w.history.replaceState({}, '', '#due');
		w.location.hash = 'tre';
		await new Promise((r) => setTimeout(r, 100));
		expect(prima.filter((v) => v.type === 'preview:dove').map((v) => v.href)).toEqual([
			`${base}#uno`,
			`${base}#due`,
			`${base}#tre`
		]);
		// un indirizzo che non cambia non si ridice
		prima.length = 0;
		w.history.replaceState({}, '', '#tre');
		await new Promise((r) => setTimeout(r, 50));
		expect(prima.filter((v) => v.type === 'preview:dove')).toEqual([]);
		// e il sito continua a funzionare: la storia si naviga come prima
		w.history.back();
		await new Promise((r) => setTimeout(r, 100));
		expect(w.location.href.startsWith(base)).toBe(true);
	} finally {
		window.removeEventListener('message', ascolta);
		cornice.remove();
	}
});
