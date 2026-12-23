import { test, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Turno from '../src/lib/interfaccia/conversazione/Turno.svelte';
import { rimastoDopoIlFermo } from '../src/lib/chat/fermato';
import type { UiMessage } from '../src/lib/chat/types';

// Le decisioni del proprietario dell'08/12/2026 sul turno (revisione estetica, giudizio b8 e b24):
//  1. la domanda dell'AI, una volta risposta, resta la carta della domanda, senza ciò che dice che aspetta, e l'esito dice
//     «Ti ha chiesto» (non «Fatto», che direbbe fatto un turno che ha solo chiesto);
//  2. dopo «Ferma», sotto «Fermato dopo N secondi», una riga dell'app su che cosa è rimasto, secondo i file cambiati.
// Il turno è quello del design system (`componenti/turno.css`); il computer finto lo prova `e2e/domande.spec.ts`.

const DOMANDA =
	'Il modulo in inglese lo metto nella stessa pagina, sotto quello in italiano, o in una pagina a parte?';

const testo = (frasi: string[]) => ({
	kind: 'text' as const,
	id: 't1',
	role: 'assistant' as const,
	sentences: frasi,
	draft: ''
});
const scrive = (id: string, file: string) => [
	{
		kind: 'tool_use' as const,
		id,
		toolName: 'Write',
		input: { file_path: `/p/trattoria/${file}`, content: 'a\n' },
		toolUseId: id,
		at: 1
	},
	{
		kind: 'tool_result' as const,
		id: `${id}r`,
		output: 'ok',
		isError: false,
		toolUseId: id,
		at: 2
	}
];
const risposta = (blocks: UiMessage['blocks'], resto: Partial<UiMessage> = {}): UiMessage =>
	({ id: 'm1', role: 'assistant', at: 1, durata: 5000, blocks, ...resto }) as UiMessage;

const esito = (c: Element) => c.querySelector('.turno__esito') as HTMLElement;
const parole = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
/** Le parole di un pezzo senza la sua ora: dal disegno v1.8.41 (#354) l'ora chiude il blocco, a destra, e non è una parola della frase. */
const paroleSenzaOra = (e: Element) => {
	const copia = e.cloneNode(true) as Element;
	for (const t of copia.querySelectorAll('time')) t.remove();
	return parole(copia);
};

// ---------- 1. La domanda risposta ----------

test('la domanda risposta resta la carta, senza ciò che dice che aspetta; l’esito dice «Ti ha chiesto»', async () => {
	const screen = await render(Turno, {
		risposta: risposta([testo([DOMANDA])]),
		nomeAi: 'Claude',
		inAttesa: false
	});
	const carta = screen.container.querySelector('.turno__chiede') as HTMLElement;
	expect(carta, 'la carta della domanda c’è anche dopo la risposta').not.toBeNull();
	expect(parole(carta)).toBe(`Claude ti chiede: ${DOMANDA}`);
	// niente «Claude aspetta», niente comandi per rispondere
	expect(screen.container.textContent).not.toMatch(/aspetta/i);
	expect(screen.container.textContent).not.toContain('Rispondi qui sotto');
	expect(carta.querySelectorAll('button, a')).toHaveLength(0);
	// la domanda sta nella carta e basta, non anche come testo sopra
	expect(screen.container.textContent!.split('lo metto nella stessa pagina')).toHaveLength(2);
	// l'esito: «Ti ha chiesto · in 5 secondi», mai «Fatto»
	expect(parole(esito(screen.container))).toMatch(/^Ti ha chiesto in 5 secondi/);
	expect(screen.container.querySelector('.fatto')).toBeNull();
	expect(screen.container.textContent).not.toContain('Fatto');
	// una domanda senza lavoro prima non ha niente da raccontare, come mentre aspettava: nessun «Che cosa ha fatto»
	expect(screen.getByRole('button', { name: 'Che cosa ha fatto' }).all()).toHaveLength(0);
});

test('la domanda che aspetta ancora tiene «Rispondi qui sotto» e nessun esito (non cambia)', async () => {
	const screen = await render(Turno, {
		risposta: risposta([testo([DOMANDA])]),
		nomeAi: 'Claude',
		inAttesa: true
	});
	const carta = screen.container.querySelector('.turno__chiede') as HTMLElement;
	expect(paroleSenzaOra(carta)).toBe(
		`Claude ti chiede: ${DOMANDA} Rispondi qui sotto: Claude aspetta.`
	);
	// l'ora chiude la nota della carta, a destra: il lettore di schermo la sente dopo le parole
	expect(carta.querySelector('small')!.lastElementChild?.tagName).toBe('TIME');
	expect(screen.container.textContent).not.toContain('Ti ha chiesto');
	expect(screen.container.textContent).not.toContain('Fatto');
});

test('quando la persona risponde la stessa carta resta, e perde solo la riga che aspetta (non si rimonta)', async () => {
	const r = risposta([testo([DOMANDA])]);
	const screen = await render(Turno, { risposta: r, nomeAi: 'Claude', inAttesa: true });
	const prima = screen.container.querySelector('.turno__chiede');
	expect(prima).not.toBeNull();
	await screen.rerender({ risposta: r, nomeAi: 'Claude', inAttesa: false });
	const dopo = screen.container.querySelector('.turno__chiede');
	expect(dopo, 'è lo stesso pezzo: non sparisce e non rientra').toBe(prima);
	expect(parole(dopo!)).toBe(`Claude ti chiede: ${DOMANDA}`);
	expect(parole(esito(screen.container))).toMatch(/^Ti ha chiesto in 5 secondi/);
});

test('con lo strumento delle domande: le scelte che l’AI ha offerto restano, la riga che aspetta no', async () => {
	const screen = await render(Turno, {
		risposta: risposta([
			testo(['Prima di cominciare ti faccio una domanda.']),
			{
				kind: 'question',
				id: 'q1',
				domande: ['Dove metto il modulo?'],
				opzioni: ['Nella stessa pagina', 'In una pagina a parte']
			} as UiMessage['blocks'][number]
		]),
		nomeAi: 'Claude',
		inAttesa: false
	});
	const carta = screen.container.querySelector('.turno__chiede') as HTMLElement;
	expect(parole(carta)).toBe(
		'Claude ti chiede: Dove metto il modulo? Nella stessa pagina · In una pagina a parte'
	);
	expect(parole(esito(screen.container))).toMatch(/^Ti ha chiesto in 5 secondi/);
});

test('un turno che ha lavorato e poi chiesto: carta, «Ti ha chiesto» e «Che cosa ha fatto»', async () => {
	const screen = await render(Turno, {
		risposta: risposta([
			...scrive('w1', 'index.html'),
			testo(['Ho guardato la pagina.\n\n' + DOMANDA])
		]),
		nomeAi: 'Claude',
		inAttesa: false
	});
	expect(parole(screen.container.querySelector('.turno__chiede')!)).toBe(
		`Claude ti chiede: ${DOMANDA}`
	);
	// ciò che sta prima della domanda resta la risposta
	expect(parole(screen.container.querySelector('.turno__risposta')!)).toBe(
		'Ho guardato la pagina.'
	);
	expect(parole(esito(screen.container))).toMatch(/^Ti ha chiesto in 5 secondi/);
	expect(screen.container.querySelector('.fatto')).toBeNull();
	expect(screen.getByRole('button', { name: 'Che cosa ha fatto' }).all()).toHaveLength(1);
});

test('il lettore di schermo sente «Ti ha chiesto», non «Fatto»: il testo dell’esito è in vista dell’albero di accessibilità', async () => {
	const screen = await render(Turno, {
		risposta: risposta([testo([DOMANDA])]),
		nomeAi: 'Claude',
		inAttesa: false
	});
	const riga = esito(screen.container);
	// le parole dell'esito («Ti ha chiesto», «in 5 secondi») non sono nascoste al lettore di schermo: ciò che si vede è ciò che
	// si sente (le icone dei comandi sì, sono decorazione)
	const dette = [...riga.children].filter(
		(c) =>
			c.tagName === 'SPAN' &&
			!c.classList.contains('turno__azioni') &&
			!c.classList.contains('turno__fine')
	);
	expect(dette.map((c) => c.textContent)).toEqual(['Ti ha chiesto', 'in 5 secondi']);
	for (const c of dette) expect(c.closest('[aria-hidden="true"]')).toBeNull();
	// e l'ora è l'ultima cosa dell'esito (v1.8.41): dopo le parole e dopo i comandi, e si sente
	const fine = riga.lastElementChild as HTMLElement;
	expect(fine.classList.contains('turno__fine')).toBe(true);
	expect(fine.lastElementChild?.tagName).toBe('TIME');
	expect(fine.closest('[aria-hidden="true"]')).toBeNull();
	await expect.element(screen.getByText('Ti ha chiesto')).toBeInTheDocument();
	expect(screen.getByText('Fatto', { exact: true }).all()).toHaveLength(0);
});

test('una risposta che non chiede resta «Fatto» e non ha carta', async () => {
	const screen = await render(Turno, {
		risposta: risposta([testo(['Ho fatto la pagina con i piatti del giorno.'])]),
		nomeAi: 'Claude'
	});
	expect(screen.container.querySelector('.turno__chiede')).toBeNull();
	expect(parole(esito(screen.container))).toMatch(/^Fatto in 5 secondi/);
	expect(screen.container.textContent).not.toContain('Ti ha chiesto');
});

test('un turno fermato non ha chiesto niente: «Fermato», nessuna carta', async () => {
	const screen = await render(Turno, {
		risposta: risposta([testo([DOMANDA])], { fermata: true }),
		nomeAi: 'Claude'
	});
	expect(screen.container.querySelector('.turno__chiede')).toBeNull();
	expect(parole(esito(screen.container))).toMatch(/^Fermato dopo 5 secondi/);
	expect(screen.container.textContent).not.toContain('Ti ha chiesto');
});

// ---------- 2. Dopo «Ferma», che cosa è rimasto ----------

const fermato = (blocks: UiMessage['blocks'], resto: Partial<UiMessage> = {}): UiMessage =>
	risposta(blocks, { fermata: true, durata: 11000, ...resto });
const riga = (c: Element) => c.querySelector('.turno__nota--rimasto') as HTMLElement | null;

test('nessun file cambiato: «Nessun file è cambiato.», sotto «Fermato dopo N secondi»; la frase dell’AI resta sopra com’è', async () => {
	const screen = await render(Turno, {
		risposta: fermato([testo(['Preparo la pagina del ristorante.'])]),
		nomeAi: 'Claude'
	});
	const c = screen.container;
	expect(parole(esito(c))).toMatch(/^Fermato dopo 11 secondi/);
	expect(riga(c), 'la riga di ciò che è rimasto').not.toBeNull();
	expect(parole(riga(c)!)).toBe('Nessun file è cambiato.');
	// l'ordine: la frase dell'AI, poi l'esito, poi la riga dell'app
	const ordine = [
		...c.querySelectorAll('.turno__risposta, .turno__esito, .turno__nota--rimasto')
	].map((e) => [...e.classList].find((k) => /^turno__(risposta|esito|nota--rimasto)$/.test(k)));
	expect(ordine).toEqual(['turno__risposta', 'turno__esito', 'turno__nota--rimasto']);
	expect(parole(c.querySelector('.turno__risposta')!)).toBe('Preparo la pagina del ristorante.');
});

test('un file cambiato: la nota nomina il file', async () => {
	const screen = await render(Turno, {
		risposta: fermato([...scrive('w1', 'index.html'), testo(['Preparo il menù.'])]),
		nomeAi: 'Claude'
	});
	expect(parole(riga(screen.container)!)).toBe(
		'Prima del fermo era già cambiato un file, index.html.'
	);
});

test('con il punto sulla linea la nota dice come si torna a com’era', async () => {
	const screen = await render(Turno, {
		risposta: fermato([...scrive('w1', 'index.html')], {
			ripristino: { punto: '1730000000000-001', cambiati: 1 }
		}),
		nomeAi: 'Claude'
	});
	expect(parole(riga(screen.container)!)).toBe(
		"Prima del fermo era già cambiato un file, index.html: con il punto sulla linea torni a com'era."
	);
});

test('più file cambiati: la nota li nomina', async () => {
	const screen = await render(Turno, {
		risposta: fermato([
			...scrive('w1', 'index.html'),
			...scrive('w2', 'stile.css'),
			...scrive('w3', 'menu.html')
		]),
		nomeAi: 'Claude'
	});
	expect(parole(riga(screen.container)!)).toBe(
		'Prima del fermo erano già cambiati 3 file, index.html, stile.css e menu.html.'
	);
});

test('i file li conta l’app come per la linea e il ritorno: anche quelli cambiati da un comando', async () => {
	const screen = await render(Turno, {
		risposta: fermato([testo(['Rinomino le foto.'])], {
			ripristino: { punto: '1730000000000-001', cambiati: 4 }
		}),
		nomeAi: 'Claude'
	});
	expect(parole(riga(screen.container)!)).toBe('I 4 file cambiati fino a qui restano così.');
});

test('il conto del punto non è ancora fatto: nessuna frase che prometta «nessun file», poi arriva quella giusta', async () => {
	const conto = (cambiati: number, senzaConto: true | undefined) =>
		fermato([testo(['Rinomino le foto.'])], {
			ripristino: { punto: '1730000000000-001', cambiati, ...(senzaConto && { senzaConto }) }
		});
	const screen = await render(Turno, { risposta: conto(0, true), nomeAi: 'Claude' });
	expect(riga(screen.container), 'finché si conta non si dice «nessun file»').toBeNull();
	await screen.rerender({ risposta: conto(2, undefined), nomeAi: 'Claude' });
	expect(parole(riga(screen.container)!)).toBe('I 2 file cambiati fino a qui restano così.');
	await screen.rerender({ risposta: conto(0, undefined), nomeAi: 'Claude' });
	expect(parole(riga(screen.container)!)).toBe('Nessun file è cambiato.');
});

test('la riga c’è anche se l’AI non ha scritto niente, una riga sola sotto l’esito', async () => {
	const screen = await render(Turno, { risposta: fermato([]), nomeAi: 'Claude' });
	const c = screen.container;
	expect(parole(riga(c)!)).toBe('Nessun file è cambiato.');
	expect(c.querySelector('.turno__nota--fermo'), 'la nota sopra l’esito non c’è più').toBeNull();
	expect(c.querySelectorAll('.turno__nota')).toHaveLength(1);
});

test('la riga è una frase di Reasonance, nella voce delle righe d’esito: piccola e nel grigio terzo', async () => {
	const screen = await render(Turno, {
		risposta: fermato([testo(['Preparo la pagina del ristorante.'])]),
		nomeAi: 'Claude'
	});
	const r = riga(screen.container)!;
	const e = esito(screen.container);
	const stile = (x: Element) => getComputedStyle(x);
	expect(stile(r).fontSize).toBe(stile(e.querySelector('span')!).fontSize);
	expect(stile(r).color).toBe(stile(e.querySelector('span')!).color);
});

test('chi ferma il turno mentre lo guarda sente la riga, una volta; una chat riaperta non la rilegge da sola', async () => {
	const detti: string[] = [];
	const onAnnuncia = (t: string) => void detti.push(t);
	const screen = await render(Turno, {
		risposta: risposta([testo(['Preparo.'])]),
		inCorso: true,
		nomeAi: 'Claude',
		onAnnuncia
	});
	await screen.rerender({
		risposta: fermato([testo(['Preparo.'])]),
		inCorso: false,
		nomeAi: 'Claude',
		onAnnuncia
	});
	expect(detti.filter((d) => d.includes('file'))).toEqual(['Nessun file è cambiato.']);
	screen.unmount();
	const riaperta: string[] = [];
	await render(Turno, {
		risposta: fermato([testo(['Preparo.'])]),
		nomeAi: 'Claude',
		onAnnuncia: (t: string) => void riaperta.push(t)
	});
	expect(riaperta).toEqual([]);
});

test('non c’è su un turno finito da sé, né su una domanda, né mentre lavora', async () => {
	const fatto = await render(Turno, {
		risposta: risposta([...scrive('w1', 'index.html'), testo(['Fatto la pagina.'])]),
		nomeAi: 'Claude'
	});
	expect(riga(fatto.container)).toBeNull();
	fatto.unmount();
	const lavora = await render(Turno, {
		risposta: fermato([testo(['Preparo.'])]),
		inCorso: true,
		nomeAi: 'Claude'
	});
	expect(riga(lavora.container)).toBeNull();
});

// ---------- La regola, da sola ----------

test('rimastoDopoIlFermo: i file che l’app conosce, e il «non lo so ancora»', () => {
	expect(rimastoDopoIlFermo(0, undefined)).toBe(0);
	expect(rimastoDopoIlFermo(1, undefined)).toBe(1);
	expect(rimastoDopoIlFermo(2, { cambiati: 0 })).toBe(2);
	// lo vede il punto (un comando che sposta e rinomina), non l'elenco degli strumenti
	expect(rimastoDopoIlFermo(0, { cambiati: 5 })).toBe(5);
	expect(rimastoDopoIlFermo(3, { cambiati: 2 })).toBe(3);
	// il conto del punto è in corso (o non è riuscito): «nessuno» non si può promettere, un file già visto sì
	expect(rimastoDopoIlFermo(0, { cambiati: 0, senzaConto: true })).toBeNull();
	expect(rimastoDopoIlFermo(2, { cambiati: 0, senzaConto: true })).toBe(2);
});
