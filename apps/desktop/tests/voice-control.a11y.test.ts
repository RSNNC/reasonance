import { test, expect, beforeEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import App from '../src/lib/interfaccia/App.svelte';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { parseVoiceCommand } from '../src/lib/chat/voiceCommands';
import { inCoda, invia } from './aiuti/chat';

// Voce #5, Fetta 3 — si pilota a voce. Il controllo vocale (Voice Access, Voice Control, il nostro STT) attiva i
// controlli PER NOME: (1) ogni pulsante ha un nome non vuoto; (2) se ha testo VISIBILE, il nome lo CONTIENE (WCAG
// 2.5.3 Label in Name — altrimenti «clicca <testo visibile>» manca il bersaglio).

beforeEach(async () => {
	await page.viewport(1280, 800);
	localStorage.clear();
	preferences.init();
});

/** Solo il testo VISIBILE (niente sr-only né aria-hidden): ciò che leggerebbe chi parla. */
function testoVisibile(el: Element): string {
	let out = '';
	for (const n of el.childNodes) {
		if (n.nodeType === Node.TEXT_NODE) out += n.textContent ?? '';
		else if (n.nodeType === Node.ELEMENT_NODE) {
			const e = n as Element;
			if (
				e.getAttribute('aria-hidden') === 'true' ||
				e.classList.contains('sr-only') ||
				e.classList.contains('solo-lettore')
			)
				continue;
			out += testoVisibile(e);
		}
	}
	return out.replace(/\s+/g, ' ').trim();
}

function controllaPulsanti() {
	const pulsanti = [...document.querySelectorAll('button')].filter((b) => b.checkVisibility());
	expect(pulsanti.length).toBeGreaterThan(5);
	for (const b of pulsanti) {
		const nome = (b.getAttribute('aria-label') ?? testoVisibile(b)).trim();
		expect(nome, `pulsante senza nome: ${b.outerHTML.slice(0, 120)}`).not.toBe('');
		const visto = testoVisibile(b);
		// la punteggiatura che separa (il «·» del disegno, le virgole) non si pronuncia: non conta (2.5.3)
		const parole = (t: string) => t.toLowerCase().replace(/[·,]/g, ' ').replace(/\s+/g, ' ').trim();
		if (visto)
			expect(
				parole(nome).includes(parole(visto)),
				`Label-in-Name (2.5.3): il nome «${nome}» non contiene il testo visibile «${visto}»`
			).toBe(true);
	}
}

test('ogni pulsante della finestra ha un nome pronunciabile che CONTIENE il testo visibile (2.5.3)', async () => {
	await render(App);
	controllaPulsanti();
});

test('anche la conversazione al lavoro e a lavoro finito (Ferma, Pausa, i tasti della risposta, il racconto)', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await rilascia(4);
	controllaPulsanti();
	await rilascia();
	controllaPulsanti();
});

test('comandi vocali: solo frasi-comando esatte, mai dentro il testo', () => {
	expect(parseVoiceCommand('invia')).toBe('send');
	expect(parseVoiceCommand(' Invia. ')).toBe('send');
	expect(parseVoiceCommand('manda')).toBe('send');
	expect(parseVoiceCommand('annulla')).toBe('discard');
	expect(parseVoiceCommand('cancella tutto')).toBe('clear');
	expect(parseVoiceCommand('ti invia i saluti')).toBeNull();
	expect(parseVoiceCommand('invia il file al server')).toBeNull();
	expect(parseVoiceCommand('')).toBeNull();
});
