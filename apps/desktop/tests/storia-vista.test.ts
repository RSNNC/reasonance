import { test, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { expectNoA11yViolations } from '@reasonance/a11y';
import PalcoAttivita from '../src/lib/interfaccia/risultato/Storia.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';
import type { UiMessage } from '../src/lib/chat/types';

/**
 * La storia, la terza vista del risultato (`interfaccia/risultato/Storia.svelte`, porting passo 3; prima l'Attività del
 * palco): le azioni dei messaggi della chat aperta (`ui.messaggi`, vivi mentre arrivano e salvati con la chat), una per
 * riga, con il nome vero dello strumento e il file, quanto ci ha messo e le righe aggiunte; la domanda divide i turni;
 * quella in corso lo dice; un'azione andata male lo dice in parole; il dettaglio grezzo resta a richiesta.
 */
const T0 = 1_000_000;
function conversazione(): UiMessage[] {
	return [
		{
			id: 'u',
			role: 'user',
			blocks: [
				{
					kind: 'text',
					id: 'q',
					role: 'user',
					sentences: ['Fammi la pagina del negozio'],
					draft: ''
				}
			]
		},
		{
			id: 'a',
			role: 'assistant',
			blocks: [
				{
					kind: 'tool_use',
					id: '1',
					toolName: 'Read',
					input: { file_path: '/p/README.md' },
					toolUseId: 't1',
					at: T0
				},
				{
					kind: 'tool_result',
					id: '2',
					output: '# Progetto',
					isError: false,
					toolUseId: 't1',
					at: T0 + 800
				},
				{
					kind: 'tool_use',
					id: '3',
					toolName: 'Write',
					input: { file_path: '/p/index.html', content: 'a\nb\nc\nd' },
					toolUseId: 't2',
					at: T0 + 900
				},
				{
					kind: 'tool_result',
					id: '4',
					output: 'ok',
					isError: false,
					toolUseId: 't2',
					at: T0 + 5100
				},
				{
					kind: 'tool_use',
					id: '5',
					toolName: 'Bash',
					input: { command: 'npm test' },
					toolUseId: 't3',
					at: T0 + 5200
				},
				{
					kind: 'tool_result',
					id: '6',
					output: 'exit 1',
					isError: true,
					toolUseId: 't3',
					at: T0 + 6000
				}
			]
		}
	];
}

beforeEach(() => {
	ui.messaggi = [];
	ui.agenteLavora = false;
	ui.ritorno = null;
	ui.attivitaVerso = null;
});

test('senza azioni lo dice', async () => {
	const screen = await render(PalcoAttivita);
	await expect
		.element(
			screen.getByText(
				"Qui compare la storia di questa chat: le tue domande con l'ora, ciò che l'AI fa e come ci ragiona, e i punti a cui puoi tornare."
			)
		)
		.toBeVisible();
});

test('le azioni dei messaggi, una per riga, con file, tempo e righe; la domanda divide i turni', async () => {
	ui.messaggi = conversazione();
	const screen = await render(PalcoAttivita);
	await expect.element(screen.getByText('Fammi la pagina del negozio')).toBeVisible();
	const righe = screen.getByRole('listitem').all();
	expect(righe.length).toBe(3);
	await expect.element(righe[0]!).toMatchTextContent(/Read\s*README\.md.*0,8 s/s);
	await expect.element(righe[1]!).toMatchTextContent(/Write\s*index\.html.*4,2 s.*\+4/s);
	// un'azione andata male si dice in parole, non solo con il colore
	await expect.element(righe[2]!).toMatchTextContent(/non è andata a buon fine/s);
	await expectNoA11yViolations(document.body);
});

test('mentre l’agente lavora l’ultima azione è quella in corso; il dettaglio grezzo è a richiesta', async () => {
	ui.messaggi = conversazione();
	ui.agenteLavora = true;
	const screen = await render(PalcoAttivita);
	const ultima = screen.getByRole('listitem').last();
	await expect.element(ultima).toMatchTextContent(/in corso/);
	await screen.getByRole('listitem').first().getByRole('button', { name: 'Dettagli' }).click();
	await expect
		.element(screen.getByText('"file_path": "/p/README.md"', { exact: false }))
		.toBeVisible();
});

test('arriva mentre succede: un’azione nuova nei messaggi compare subito', async () => {
	ui.messaggi = conversazione();
	const screen = await render(PalcoAttivita);
	ui.messaggi[1]!.blocks.push({
		kind: 'tool_use',
		id: '7',
		toolName: 'Edit',
		input: { file_path: '/p/stile.css', old_string: 'a', new_string: 'b\nc' }
	});
	await expect.element(screen.getByText(/stile\.css/).first()).toBeVisible();
	expect(screen.getByRole('listitem').all().length).toBe(4);
});

// #377 — l'Attività è il posto di chi vuole saperne di più: il ragionamento nel punto in cui l'AI l'ha mandato (vuoto non
// si mostra), e per ogni azione il nome vero dello strumento, i dati esatti e il risultato.
test('il ragionamento sta qui, dove l’AI l’ha mandato, e ogni azione dice il nome vero dello strumento', async () => {
	ui.messaggi = [
		{
			id: 'u',
			role: 'user',
			blocks: [{ kind: 'text', id: 'q', role: 'user', sentences: ['Elenca i file'], draft: '' }]
		},
		{
			id: 'a',
			role: 'assistant',
			blocks: [
				{ kind: 'thinking', id: 'r0', sentences: [], draft: '' },
				{
					kind: 'thinking',
					id: 'r1',
					sentences: ['Prima guardo che cosa c’è nella cartella, poi scrivo la nota. '],
					draft: ''
				},
				{
					kind: 'tool_use',
					id: 'c',
					toolName: 'run_command',
					input: { CommandLine: 'ls -1' },
					action: { kind: 'run-command', command: 'ls -1' },
					toolUseId: 't'
				},
				{ kind: 'tool_result', id: 'r', output: 'index.html', isError: false, toolUseId: 't' }
			]
		}
	];
	const screen = await render(PalcoAttivita);
	// il ragionamento sta nei dettagli dell'azione che viene dopo (percorso-v1.4, P10); quello vuoto (cifrato, #146) no
	const voci = document.querySelectorAll('.storia__azioni > li');
	expect(voci.length).toBe(1);
	expect(voci[0]!.textContent).toMatch(/run_command\s*ls -1/);
	expect(document.querySelectorAll('.azione__ragionamento')).toHaveLength(1);

	// le foto da guardare: chiusa, poi aperta (screenshot-app-test/377)
	await page.viewport(560, 420);
	await page.screenshot({ path: '../../../screenshot-app-test/377/attivita-chiusa.png' });
	const dettagli = screen.getByRole('button', { name: 'Dettagli' });
	await expect.element(dettagli).toHaveAttribute('aria-expanded', 'false');
	await dettagli.click();
	await expect
		.element(screen.getByRole('button', { name: 'Nascondi i dettagli' }))
		.toHaveAttribute('aria-expanded', 'true');
	await expect.element(screen.getByText(/spesso è solo un riassunto/)).toBeVisible();
	await expect.element(screen.getByText(/Prima guardo/)).toBeVisible();
	await expect.element(screen.getByText(/"CommandLine": "ls -1"/)).toBeVisible();
	await expect.element(screen.getByText('Che cosa è tornato')).toBeVisible();
	await page.screenshot({ path: '../../../screenshot-app-test/377/attivita-aperta.png' });
	await expectNoA11yViolations(screen.container);
});

// #381 — la storia della chat: i giorni, ogni domanda con la sua ora (del dispositivo), la fine del turno con «Torna a
// prima di questa risposta», i ritorni all'ora in cui sono successi con «Annulla il ritorno», e gli annullamenti.
const alle = (h: number, m: number) => {
	const d = new Date();
	return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
};
function storiaConRitorno(annullato?: number): UiMessage[] {
	return [
		{
			id: 'u1',
			role: 'user',
			at: alle(10, 42),
			blocks: [{ kind: 'text', id: 'q1', role: 'user', sentences: ['Fai tutto rosso'], draft: '' }]
		},
		{
			id: 'a1',
			role: 'assistant',
			at: alle(10, 42),
			durata: 12_300,
			modello: 'claude-sonnet-5-5',
			blocks: [
				{
					kind: 'tool_use',
					id: 'b',
					toolName: 'Bash',
					input: { command: "printf '<h1>ROSSA</h1>' > index.html" },
					toolUseId: 't',
					at: alle(10, 42) + 7_000
				},
				{
					kind: 'tool_result',
					id: 'r',
					output: '',
					isError: false,
					toolUseId: 't',
					at: alle(10, 42) + 7_400
				}
			],
			ripristino: {
				punto: 'p1',
				cambiati: 2,
				ritorni: [
					{
						at: alle(10, 47),
						annulla: 'p2',
						esito: "1 file tornato com'era, 1 file nuovo tolto.",
						...(annullato ? { annullato } : {})
					}
				]
			}
		},
		{
			id: 'u2',
			role: 'user',
			at: alle(10, 51),
			blocks: [
				{ kind: 'text', id: 'q2', role: 'user', sentences: ['Aggiungi gli orari'], draft: '' }
			]
		},
		{ id: 'a2', role: 'assistant', at: alle(10, 51), durata: 4_100, blocks: [] }
	];
}

test('la storia: il giorno, l’ora di ogni domanda, la fine del turno, il ritorno con «Annulla il ritorno»', async () => {
	const chiesti: string[] = [];
	ui.ritorno = {
		torna: (id) => chiesti.push(`torna ${id}`),
		annulla: (id, k) => chiesti.push(`annulla ${id} ${k}`),
		confermaAnnullo: () => {},
		lasciaStareAnnullo: () => {}
	};
	ui.messaggi = storiaConRitorno();
	const screen = await render(PalcoAttivita);
	await expect.element(screen.getByRole('heading', { name: /^Oggi, / })).toBeVisible();
	const righe = [...screen.container.querySelectorAll('.storia__turno, .storia__evento')].map(
		(p) =>
			`${p.querySelector('time')?.textContent} ${p.querySelector('.storia__domanda, span')?.textContent?.replace(/\s+/g, ' ').trim()}`
	);
	expect(righe).toEqual([
		'10:42 Fai tutto rosso',
		"10:47 Sei tornato a prima di «Fai tutto rosso»: 1 file tornato com'era, 1 file nuovo tolto.",
		'10:51 Aggiungi gli orari'
	]);
	// l'ora esatta, passandoci sopra, e quella dell'azione nei dettagli
	const prima = screen.container.querySelector('.storia__turno time')!;
	expect(prima.getAttribute('title')).toMatch(/10:42$/);
	expect(prima.getAttribute('datetime')).toBe(new Date(alle(10, 42)).toISOString());
	const fine = screen.container.querySelectorAll('.storia__esito');
	expect(fine[0]!.textContent?.replace(/\s+/g, ' ')).toContain(
		'Fatto · in 12 secondi · con Sonnet 5.5 · 2 file cambiati'
	);
	expect(fine[1]!.textContent?.replace(/\s+/g, ' ')).toContain('Fatto · in 4 secondi');
	// finché il ritorno vale, da quella risposta non si torna: si annulla
	expect(
		screen.getByRole('button', { name: 'Torna a prima di questa richiesta' }).all()
	).toHaveLength(0);
	const annulla = screen.getByRole('button', { name: 'Annulla il ritorno' });
	// il pulsante dice di quale ritorno è
	expect(annulla.element().getAttribute('aria-describedby')).toBe('evento-a1-ritorno-0');
	await annulla.click();
	expect(chiesti).toEqual(['annulla a1 0']);
	// il momento esatto dell'azione sta nel suggerimento del suo momento
	expect(
		screen.container.querySelector('.storia__azioni li > span[title]')?.getAttribute('title')
	).toBe('Iniziata alle 10:42:07');
	await screen.getByRole('button', { name: 'Dettagli' }).first().click();
	await expect.element(screen.getByText(/^Che cosa ha usato/).first()).toBeVisible();
	await page.viewport(560, 520);
	await page.screenshot({ path: '../../../screenshot-app-test/381/storia-ritorno.png' });
	await expectNoA11yViolations(screen.container);
});

test('annullato il ritorno: la riga lo dice, e da quella risposta si torna di nuovo', async () => {
	const chiesti: string[] = [];
	ui.ritorno = {
		torna: (id) => chiesti.push(`torna ${id}`),
		annulla: () => {},
		confermaAnnullo: () => {},
		lasciaStareAnnullo: () => {}
	};
	ui.messaggi = storiaConRitorno(alle(10, 55));
	const screen = await render(PalcoAttivita);
	await expect.element(screen.getByText(/Ritorno delle 10:47 annullato/)).toBeVisible();
	expect(screen.getByRole('button', { name: 'Annulla il ritorno' }).all()).toHaveLength(0);
	const torna = screen.getByRole('button', { name: 'Torna a prima di questa richiesta' });
	expect(torna.element().getAttribute('aria-describedby')).toBe('storia-u1');
	await torna.click();
	expect(chiesti).toEqual(['torna a1']);
	// in fondo, dopo la domanda delle 10:51
	const ultime = [...screen.container.querySelectorAll('.storia__turno, .storia__evento')].map(
		(p) => p.querySelector('time')?.textContent
	);
	expect(ultime).toEqual(['10:42', '10:47', '10:51', '10:55']);
	await page.viewport(560, 520);
	await page.screenshot({ path: '../../../screenshot-app-test/381/storia-annullato.png' });
});

test('mentre l’AI lavora, dalla storia non si torna e non si annulla', async () => {
	ui.ritorno = {
		torna: () => {},
		annulla: () => {},
		confermaAnnullo: () => {},
		lasciaStareAnnullo: () => {}
	};
	ui.messaggi = storiaConRitorno();
	ui.agenteLavora = true;
	const screen = await render(PalcoAttivita);
	await expect.element(screen.getByRole('heading', { name: /^Oggi, / })).toBeVisible();
	expect(screen.getByRole('button', { name: 'Annulla il ritorno' }).all()).toHaveLength(0);
	expect(
		screen.getByRole('button', { name: 'Torna a prima di questa richiesta' }).all()
	).toHaveLength(0);
});

test('da «Tutte le azioni nella storia» si arriva al turno di quella risposta, col fuoco sul turno', async () => {
	ui.messaggi = storiaConRitorno();
	ui.attivitaVerso = 'a1';
	const screen = await render(PalcoAttivita);
	await expect.poll(() => document.activeElement?.textContent).toContain('Fai tutto rosso');
	expect(ui.attivitaVerso).toBeNull();
	expect(document.activeElement).toBe(screen.container.querySelector('[data-turno="a1"]'));
});

// #392 (passo 3 del porting): nel disegno le azioni di una richiesta finiscono con una riga sola, «14 azioni, 6 file,
// 2 min 10 s», nella colonna dell'ora il totale. A turno finito e con la durata; mentre lavora non c'è.
test('le azioni di un turno finito chiudono con «N azioni, N file, tempo»; mentre lavora non c’è', async () => {
	const messaggi = conversazione();
	messaggi[1]!.durata = 130_000;
	ui.messaggi = messaggi;
	const screen = await render(PalcoAttivita);
	const righe = [...document.querySelectorAll('.storia__azioni > li')];
	expect(righe.length).toBe(4); // le tre azioni e la riga che le chiude
	const ultima = righe.at(-1)!;
	expect(ultima.textContent?.replace(/\s+/g, ' ').trim()).toBe('2:10 3 azioni, 1 file, 2 min 10 s');
	// la riga di chiusura non è un'azione: niente «Dettagli»
	expect(ultima.querySelector('button')).toBeNull();
	await expectNoA11yViolations(screen.container);
});

test('senza durata (chat di prima) o mentre l’AI lavora, la riga di chiusura non c’è', async () => {
	const senza = conversazione();
	ui.messaggi = senza;
	await render(PalcoAttivita);
	expect(document.querySelectorAll('.storia__azioni > li').length).toBe(3);
});

test('mentre lavora non chiude le azioni: il turno non è finito', async () => {
	const lavora = conversazione();
	lavora[1]!.durata = 5_000;
	ui.messaggi = lavora;
	ui.agenteLavora = true;
	await render(PalcoAttivita);
	expect(document.querySelectorAll('.storia__azioni > li').length).toBe(3);
});
