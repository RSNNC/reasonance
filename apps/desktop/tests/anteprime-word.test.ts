import { test, expect } from 'vitest';
import { curriculum, docx, docxCattivo, PNG_UN_PIXEL } from '../e2e/fixtures/documenti';
import {
	CSP_CORNICE,
	ELEMENTI_MAX,
	SANDBOX_CORNICE,
	paginaDellaCornice,
	sanifica,
	sanificaCss,
	sanificaStile,
	type StileCornice
} from '../src/lib/file/sanifica';
import { rendiWord, frase } from '../src/lib/file/word';

/**
 * Word nel Risultato (#388): il documento è di chiunque e docx-preview non sanifica. Tre difese, ciascuna provata da sola:
 * l'elenco di ciò che passa (`sanifica`), la cornice isolata (`sandbox=""`) e la sua CSP. Qui, nel browser vero: file Word
 * veri fabbricati a mano (`e2e/fixtures/documenti.ts`), anche cattivi, e pagine ostili caricate nella cornice **senza** il
 * filtro, per vedere che la cornice da sola tiene (e, di controllo, che la stessa pagina senza cornice invece esegue).
 */

const STILE: StileCornice = {
	fondo: '#ffffff',
	testo: '#121212',
	carattere: '"DM Sans", sans-serif',
	margine: 0
};

/** Un albero da un testo HTML, in un documento inerte: niente immagini che si caricano, niente gestori che partono. */
function albero(html: string): HTMLElement {
	const d = document.implementation.createHTMLDocument('').createElement('div');
	d.innerHTML = html;
	return d;
}

// ---------- 1. L'elenco di ciò che passa ----------

test('sanifica: script, gestori di eventi, link, cornici, moduli, vettoriali e stili dentro il testo: via', () => {
	const cattivo = albero(
		'<p onclick="x()" class="ok" id="i" style="color:red;background:url(https://cattivo.example/a.png);font-weight:bold">Ciao ' +
			'<a href="javascript:alert(1)" onclick="x()">link</a> <a href="https://cattivo.example/">web</a>' +
			'<script>alert(1)</script><style>p{background:url(//cattivo.example)}</style>' +
			'<iframe src="https://cattivo.example"></iframe><object data="x"></object><embed src="x"><form action="x"><input name="a"><button>vai</button></form>' +
			'<svg onload="x()"><script>x()</script><circle/></svg><math><mi>x</mi></math><base href="https://cattivo.example/"><meta http-equiv="refresh" content="0;url=https://cattivo.example"><link rel="stylesheet" href="https://cattivo.example/s.css">' +
			'<template><p>nascosto</p></template><noscript><p>ns</p></noscript><textarea>t</textarea><video src="x"></video><audio src="x"></audio>' +
			'<img src="https://cattivo.example/p.png" alt="remota"><img src="javascript:alert(1)"><img src="data:text/html,<script>alert(1)</script>"><img src="data:image/png;base64,AAAA" onerror="x()" alt="ok">' +
			'<table><tr><td colspan="2" onmouseover="x()">cella</td></tr></table></p>'
	);
	const { html, troncato } = sanifica(cattivo);
	expect(troncato).toBe(false);
	const doc = albero(html);
	// il testo resta
	expect(doc.textContent).toContain('Ciao');
	expect(doc.textContent).toContain('link');
	expect(doc.textContent).toContain('web');
	expect(doc.textContent).toContain('cella');
	// i tag che non sono di testo e di tabella non ci sono (il loro testo, per i tag che lo hanno, sì: non è eseguibile)
	for (const t of [
		'script',
		'style',
		'iframe',
		'object',
		'embed',
		'form',
		'input',
		'button',
		'svg',
		'math',
		'base',
		'meta',
		'link',
		'template',
		'noscript',
		'textarea',
		'video',
		'audio',
		'a'
	])
		expect(doc.querySelector(t), `<${t}>`).toBeNull();
	// nessun attributo che esegue o scarica
	for (const el of doc.querySelectorAll('*')) {
		for (const a of Array.from(el.attributes)) {
			expect(/^on/i.test(a.name), `${el.localName}[${a.name}]`).toBe(false);
			expect(
				['href', 'id', 'action', 'formaction', 'srcset', 'xlink:href'].includes(a.name),
				`${el.localName}[${a.name}]`
			).toBe(false);
		}
	}
	// gli stili in riga perdono ciò che esce dalla pagina, tengono il resto
	const p = doc.querySelector('p')!;
	expect(p.getAttribute('style')).toBe('color:red; font-weight:bold');
	expect(p.classList.contains('ok')).toBe(true);
	// le immagini: solo `data:image/png|jpeg|gif|webp|bmp`
	const immagini = Array.from(doc.querySelectorAll('img'));
	expect(immagini.map((i) => i.getAttribute('src'))).toEqual(['data:image/png;base64,AAAA']);
	expect(doc.querySelector('td')?.getAttribute('colspan')).toBe('2');
	expect(html).not.toMatch(/javascript:|cattivo\.example|onerror|onclick|<script|url\(/i);
});

test('sanifica: la mutazione dei documenti (testo dentro tag che l’HTML trasforma) non crea ciò che è stato tolto', () => {
	// il classico: il testo di uno `<style>` o di un `<title>` dentro una tabella o dentro `<svg>`/`<math>` che cambia significato
	// quando lo si rilegge. Qui si costruisce un albero nuovo: ciò che non è previsto non c'è, e il testo si scrive con l'escape.
	const vettori = [
		'<svg><style><img src=x onerror=alert(1)></style></svg>',
		'<math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>',
		'<table><style><img src=x onerror=alert(1)></style></table>',
		'<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
		'<p><a href=x><b>uno</a></b><b>due</b></p>',
		'<select><template><img src=x onerror=alert(1)></template></select>',
		'<textarea></textarea><img src=x onerror=alert(1)>'
	];
	for (const v of vettori) {
		const { html } = sanifica(albero(v));
		// riletto come lo rilegge un browser, non ha né gestori né immagini remote né script
		const riletto = albero(html);
		expect(
			riletto.querySelector(
				'[onerror], script, style, svg, math, template, noscript, textarea, select'
			),
			v
		).toBeNull();
		for (const img of riletto.querySelectorAll('img'))
			expect(img.getAttribute('src') ?? '').toMatch(/^data:image\//);
	}
});

test('sanifica: oltre il massimo di elementi il documento si tronca, e lo dice', () => {
	const tanti = albero('<p>x</p>'.repeat(500));
	const r = sanifica(tanti, 100);
	expect(r.troncato).toBe(true);
	expect(albero(r.html).querySelectorAll('p').length).toBeLessThanOrEqual(100);
	expect(sanifica(albero('<p>x</p>'.repeat(50)), 100).troncato).toBe(false);
	expect(ELEMENTI_MAX).toBeGreaterThan(1000);
});

test('sanificaCss e sanificaStile: niente rete, niente font, niente uscita dal foglio', () => {
	const css = sanificaCss(
		'@import url(https://cattivo.example/a.css);@charset "x";@font-face{font-family:F;src:url(https://cattivo.example/f.woff)}' +
			'p{background:url(//cattivo.example/b.png) red;color:blue}/* url(x) */ q{behavior:url(x.htc);-moz-binding:url(x);width:expression(alert(1))}</style><script>x()</script>'
	);
	expect(css).not.toMatch(
		/@import|@font-face|@charset|cattivo|behavior|-moz-binding|expression\(|<\/?style|url\(/i
	);
	expect(css).toContain('color:blue');
	expect(
		sanificaStile('color:red;background-image:url(x);margin:0;width:expression(1);behavior:url(x)')
	).toBe('color:red; margin:0');
});

// ---------- 2. La pagina della cornice ----------

test('la pagina della cornice: la CSP prima di tutto, il carattere di ripiego dopo ogni font-family, niente uscita dal <style>', () => {
	const pagina = paginaDellaCornice(
		'<p>ciao</p>',
		['.docx p{font-family:Calibri;color:red}', 'x{}</style><script>x()</script>'],
		STILE
	);
	// la CSP è il primo elemento dopo la codifica: vale per tutto ciò che viene dopo
	expect(pagina.indexOf('Content-Security-Policy')).toBeGreaterThan(0);
	expect(pagina.indexOf('Content-Security-Policy')).toBeLessThan(pagina.indexOf('<style>'));
	expect(pagina).toContain(`content="${CSP_CORNICE}"`);
	expect(CSP_CORNICE).toBe("default-src 'none'; img-src data:; style-src 'unsafe-inline'");
	expect(SANDBOX_CORNICE).toBe('');
	expect(pagina).toContain('font-family: Calibri, "DM Sans", sans-serif');
	expect(pagina).not.toMatch(/<script/i);
	expect((pagina.match(/<\/style>/g) ?? []).length).toBe(3); // base + i due fogli, ognuno chiuso una volta
	// i colori e il carattere dei token non portano fuori dall'attributo
	const sporco = paginaDellaCornice('<p>x</p>', [], {
		...STILE,
		fondo: 'red;}</style><script>x()</script>',
		carattere: 'a;}</style><script>x()</script>'
	});
	expect(sporco).not.toMatch(/<script/i);
});

// Revisione estetica, c P13: dentro la cornice la barra di scorrimento è sottile e del colore dei token, non la barra grigia con le
// frecce del sistema. Senza `barra` la pagina resta com'era.
test('la barra di scorrimento della cornice è sottile, nel colore dei token (P13)', async () => {
	const pagina = paginaDellaCornice('<p>x</p>', [], { ...STILE, barra: 'rgb(150, 150, 150)' });
	expect(pagina).toContain('scrollbar-width:thin;scrollbar-color:rgb(150, 150, 150) transparent');
	expect(paginaDellaCornice('<p>x</p>', [], STILE)).not.toContain('scrollbar-width');
	// resa davvero: nella cornice isolata l'elemento radice ha la barra sottile
	const cornice = document.createElement('iframe');
	cornice.setAttribute('sandbox', SANDBOX_CORNICE);
	cornice.srcdoc = paginaDellaCornice('<p>x</p>', [], { ...STILE, barra: 'rgb(150, 150, 150)' });
	document.body.appendChild(cornice);
	await new Promise<void>((ok) => cornice.addEventListener('load', () => ok(), { once: true }));
	// la cornice non ha la stessa origine: si guarda dal documento che la contiene, con un clone senza sandbox
	const prova = document.createElement('iframe');
	prova.srcdoc = pagina;
	document.body.appendChild(prova);
	await new Promise<void>((ok) => prova.addEventListener('load', () => ok(), { once: true }));
	expect(getComputedStyle(prova.contentDocument!.documentElement).scrollbarWidth).toBe('thin');
	cornice.remove();
	prova.remove();
});

// ---------- 3. Un documento Word vero ----------

test('un documento Word vero: titolo, stili, elenco, tabella e immagine arrivano, senza link né rete', async () => {
	const byte = await curriculum();
	const r = await rendiWord(
		byte.buffer.slice(byte.byteOffset, byte.byteOffset + byte.byteLength) as ArrayBuffer,
		STILE
	);
	expect(r.troncato).toBe(false);
	const doc = albero(r.pagina.slice(r.pagina.indexOf('<body>') + 6, r.pagina.indexOf('</body>')));
	expect(doc.textContent).toContain('Maria Rossi');
	expect(doc.textContent).toContain('Ciclofficina Rossi');
	expect(doc.querySelector('b, strong, [style*="bold"], span[class*="docx"]')).not.toBeNull();
	expect(doc.querySelector('table')).not.toBeNull();
	expect(doc.querySelectorAll('tr')).toHaveLength(3);
	expect(doc.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
	expect(doc.textContent).toContain('Inglese, buono');
	// la cornice
	expect(r.pagina).toContain(`content="${CSP_CORNICE}"`);
	expect(r.pagina).not.toMatch(/<script|javascript:|blob:|@font-face|url\(http/i);
});

test('un documento cattivo: il testo resta, tutto ciò che esce o esegue no', async () => {
	const byte = await docxCattivo();
	const r = await rendiWord(
		byte.buffer.slice(byte.byteOffset, byte.byteOffset + byte.byteLength) as ArrayBuffer,
		STILE
	);
	// la pagina riletta in un documento inerte, come la rilegge il browser nella cornice
	const pagina = new DOMParser().parseFromString(r.pagina, 'text/html');
	const testo = pagina.body.textContent ?? '';
	// il testo resta: anche quello che sembra codice è solo testo (con l'escape)
	expect(testo).toContain('Testo normale che deve restare.');
	expect(testo).toContain('<script>window.top.sporco = 1</script>');
	for (const t of ['link-javascript', 'link-data', 'link-file', 'link-web'])
		expect(testo).toContain(t);
	// ma nessun tag che esegue o carica, nessun attributo che esegue o porta fuori
	expect(
		pagina.querySelectorAll('script, iframe, object, embed, form, a, svg, link, base, style[src]')
	).toHaveLength(0);
	expect(
		Array.from(pagina.querySelectorAll('meta')).map(
			(m) => m.getAttribute('http-equiv') ?? m.getAttribute('charset')
		)
	).toEqual(['utf-8', 'Content-Security-Policy']);
	for (const el of pagina.querySelectorAll('*')) {
		for (const a of Array.from(el.attributes)) {
			expect(/^on/i.test(a.name), `${el.localName}[${a.name}]`).toBe(false);
			expect(
				['href', 'src', 'srcset', 'action', 'xlink:href'].includes(a.name) &&
					!(el.localName === 'img'),
				`${el.localName}[${a.name}]`
			).toBe(false);
		}
	}
	for (const img of pagina.querySelectorAll('img'))
		expect(img.getAttribute('src')).toMatch(/^data:image\/(png|jpeg|gif|webp|bmp);base64,/);
	// gli stili (fogli e in riga) non vanno in rete e non portano `</style>`
	const stili = [
		...Array.from(pagina.querySelectorAll('style')).map((x) => x.textContent ?? ''),
		...Array.from(pagina.querySelectorAll('[style]')).map((x) => x.getAttribute('style') ?? '')
	].join('\n');
	expect(stili).not.toMatch(/url\s*\(|@import|@font-face|cattivo\.example|<\/?(style|script)/i);
	expect(pagina.querySelectorAll('style')).toHaveLength((r.pagina.match(/<style>/g) ?? []).length);
});

test('un documento rovinato si rifiuta con una frase, non si disegna a metà', async () => {
	const e = await rendiWord(
		new TextEncoder().encode('non è uno zip').buffer as ArrayBuffer,
		STILE
	).then(
		() => null,
		(x: unknown) => x
	);
	expect(e).not.toBeNull();
	expect(frase(e)).toBe('il lettore non riesce ad aprirlo: il file potrebbe essere rovinato');
	expect(frase({ name: 'TempoScaduto' })).toBe('ci mette troppo ad aprirsi');
	// non lascia niente nella pagina
	expect(document.querySelector('[data-ospite-word]')).toBeNull();
});

test('un documento lunghissimo si tronca ai primi elementi, senza bloccare la pagina', async () => {
	const byte = await docx({ titolo: 'Lungo', riempimento: 12_000 });
	const t0 = performance.now();
	const r = await rendiWord(
		byte.buffer.slice(byte.byteOffset, byte.byteOffset + byte.byteLength) as ArrayBuffer,
		STILE
	);
	const ms = performance.now() - t0;
	const doc = albero(r.pagina.slice(r.pagina.indexOf('<body>') + 6, r.pagina.indexOf('</body>')));
	expect(doc.textContent).toContain('Riga di riempimento numero 1,');
	expect(doc.querySelectorAll('*').length).toBeLessThanOrEqual(ELEMENTI_MAX + 5);
	expect(ms, `ci ha messo ${Math.round(ms)} ms`).toBeLessThan(15_000);
	void PNG_UN_PIXEL;
}, 30_000);

// ---------- 4. La cornice da sola (senza il filtro) ----------

/** Una pagina ostile: ogni via per eseguire qualcosa o parlare con la rete, scritta a mano, senza filtro. */
const OSTILE =
	'<script>parent.postMessage("script","*")</script>' +
	'<img src="x" onerror="parent.postMessage(\'onerror\',\'*\')">' +
	"<svg onload=\"parent.postMessage('svg','*')\"></svg>" +
	"<body onload=\"parent.postMessage('onload','*')\">" +
	'<style>@import url(https://cattivo.example/a.css);</style>' +
	'<p>testo</p>';

async function messaggiDa(iframe: HTMLIFrameElement, attesa = 600): Promise<string[]> {
	const arrivati: string[] = [];
	const ascolta = (e: MessageEvent) => {
		if (e.source === iframe.contentWindow) arrivati.push(String(e.data));
	};
	window.addEventListener('message', ascolta);
	document.body.append(iframe);
	await new Promise((ok) => iframe.addEventListener('load', ok, { once: true }));
	await new Promise((ok) => setTimeout(ok, attesa));
	window.removeEventListener('message', ascolta);
	iframe.remove();
	return arrivati;
}

test('la cornice isolata, da sola, non esegue niente di una pagina ostile (e la stessa pagina senza cornice sì)', async () => {
	// controllo: senza `sandbox` e senza CSP la pagina ostile esegue, e il rivelatore se ne accorge
	const libero = document.createElement('iframe');
	libero.srcdoc = `<!doctype html><html><body>${OSTILE}</body></html>`;
	const eseguiti = await messaggiDa(libero);
	expect(eseguiti.length, 'il rivelatore deve vedere la pagina libera eseguire').toBeGreaterThan(0);

	// la cornice vera: stessa pagina ostile, dentro la nostra pagina (CSP) e il nostro `sandbox=""`
	const cornice = document.createElement('iframe');
	cornice.setAttribute('sandbox', SANDBOX_CORNICE);
	cornice.srcdoc = paginaDellaCornice(OSTILE, [], STILE);
	expect(await messaggiDa(cornice)).toEqual([]);

	// e solo la CSP (senza `sandbox`) tiene gli script; solo il `sandbox` (senza CSP) pure: ciascuna basta da sola
	const soloCsp = document.createElement('iframe');
	soloCsp.srcdoc = paginaDellaCornice(OSTILE, [], STILE);
	expect(await messaggiDa(soloCsp), 'solo la CSP').toEqual([]);
	const soloSandbox = document.createElement('iframe');
	soloSandbox.setAttribute('sandbox', SANDBOX_CORNICE);
	soloSandbox.srcdoc = `<!doctype html><html><body>${OSTILE}</body></html>`;
	expect(await messaggiDa(soloSandbox), 'solo il sandbox').toEqual([]);
});

test('la cornice ha un’origine opaca: la pagina non può leggerla né toccarla', async () => {
	const cornice = document.createElement('iframe');
	cornice.setAttribute('sandbox', SANDBOX_CORNICE);
	cornice.srcdoc = paginaDellaCornice('<p>riservato</p>', [], STILE);
	document.body.append(cornice);
	await new Promise((ok) => cornice.addEventListener('load', ok, { once: true }));
	expect(cornice.contentDocument).toBeNull();
	expect(() => cornice.contentWindow!.document).toThrow();
	cornice.remove();
});
