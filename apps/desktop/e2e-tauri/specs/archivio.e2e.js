import { $, browser, expect } from '@wdio/globals';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { apriChat, azzeraChat, campo, invocaApp, titoliNellaColonna } from '../aiuti.js';

// #308 P-03 — le chat su disco nell'app vera (interfaccia nuova: la colonna dei progetti, la bolla con le foto): la migrazione dalla vecchia voce di localStorage al
// primo avvio, e una chat oltre i ~5 MB di quota che prima la facevano perdere in silenzio.
// L'archivio è quello di prova del giro (`wdio.conf.js`), mai quello vero di chi lancia i test.

const ARCHIVIO = process.env.REASONANCE_ARCHIVIO_DIR;
const CHIAVE = 'reasonance.chats.v1';
// PNG 1×1 vero: il browser lo decodifica (naturalWidth 1), quindi si vede se arriva intero.
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
	'base64'
);

function messaggioConFoto(byte) {
	return [
		{
			id: 'u1',
			role: 'user',
			blocks: [
				{ kind: 'text', id: 't1', role: 'user', sentences: ['Guarda questa foto'], draft: '' },
				{
					kind: 'image',
					id: 'i1',
					images: [{ mediaType: 'image/png', data: byte.toString('base64') }]
				}
			]
		},
		{
			id: 'a1',
			role: 'assistant',
			blocks: [{ kind: 'text', id: 't2', role: 'assistant', sentences: ['La vedo.'], draft: '' }]
		}
	];
}

/** L'immagine del messaggio si vede davvero: è un `blob:` letto dall'archivio, e decodificata. */
async function aspettaFotoDecodificata() {
	await browser.waitUntil(
		async () => {
			const img = await $('#turni .turno ul[aria-label="Gli allegati della domanda"] img');
			if (!(await img.isExisting())) return false;
			const src = String(await img.getProperty('src'));
			const larga = Number(await img.getProperty('naturalWidth'));
			return src.startsWith('blob:') && larga === 1;
		},
		{
			timeout: 15_000,
			interval: 250,
			timeoutMsg: 'la foto archiviata non si vede (niente blob: decodificato)'
		}
	);
}

describe('Archivio delle chat su disco (#308 P-03)', () => {
	it('al primo avvio le chat di localStorage passano sul disco, con foto e bozze', async () => {
		await azzeraChat();
		const vecchie = [
			{
				id: 'e2e-vecchia-a',
				title: 'Vecchia con foto',
				createdAt: 1000,
				updatedAt: 1000,
				draft: 'bozza rimasta a metà',
				messages: messaggioConFoto(PNG)
			},
			{
				id: 'e2e-vecchia-b',
				title: 'Vecchia senza niente',
				createdAt: 2000,
				updatedAt: 2000,
				messages: []
			}
		];
		await browser.execute((k, v) => localStorage.setItem(k, v), CHIAVE, JSON.stringify(vecchie));
		await browser.refresh();

		await apriChat('Vecchia con foto');
		// una chat senza messaggi né bozza passa sul disco (sotto) ma non sta nell'elenco, come nel percorso (revisione estetica, a P7)
		expect(await titoliNellaColonna()).not.toContain('Vecchia senza niente');
		expect(await browser.execute((k) => localStorage.getItem(k), CHIAVE)).toBeNull();

		// Sul disco: una cartella per chat, la foto come file a parte, la copia di sicurezza.
		expect(existsSync(join(ARCHIVIO, 'e2e-vecchia-a', 'chat.json'))).toBe(true);
		expect(existsSync(join(ARCHIVIO, 'e2e-vecchia-b', 'chat.json'))).toBe(true);
		expect(readdirSync(join(ARCHIVIO, 'e2e-vecchia-a', 'allegati'))).toHaveLength(1);
		expect(readdirSync(ARCHIVIO).some((n) => n.startsWith('migrazione-localstorage-'))).toBe(true);

		await aspettaFotoDecodificata();
		const composer = await campo();
		await browser.waitUntil(
			async () => (await composer.getProperty('value')) === 'bozza rimasta a metà',
			{
				timeout: 5_000,
				timeoutMsg: `la bozza non è tornata nella domanda: «${await composer.getProperty('value')}»`
			}
		);

		// Riavvio: le chat tornano dal disco (localStorage ormai non le ha più).
		await browser.refresh();
		await apriChat('Vecchia con foto');
		await aspettaFotoDecodificata();
	});

	it('una chat oltre i ~5 MB della vecchia quota si salva e torna dopo il riavvio', async () => {
		await azzeraChat();
		// Un PNG vero con 6 MB in coda: si decodifica lo stesso, e il base64 supera gli 8 MB.
		const foto = Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]);
		await invocaApp('archivio_salva_chat', {
			chat: {
				id: 'e2e-grande',
				title: 'Chat da 8 MB',
				createdAt: 3000,
				updatedAt: 3000,
				messages: messaggioConFoto(foto)
			}
		});
		await browser.refresh();

		await apriChat('Chat da 8 MB');
		await aspettaFotoDecodificata();
		const [file] = readdirSync(join(ARCHIVIO, 'e2e-grande', 'allegati'));
		expect(statSync(join(ARCHIVIO, 'e2e-grande', 'allegati', file)).size).toBe(foto.length);
		expect(statSync(join(ARCHIVIO, 'e2e-grande', 'chat.json')).size).toBeLessThan(4096);
	});
});
