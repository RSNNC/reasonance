import { $, browser, expect } from '@wdio/globals';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
	apriChat,
	azzeraChat,
	campo,
	chiudiImpostazioni,
	confermaCartella,
	conClaude,
	impostazioni,
	invocaApp
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// #355 — le notifiche del sistema sull'app VERA, con un demone di notifiche vero (dunst) su un bus D-Bus di sessione tutto
// loro e un display virtuale (`notifiche-vere.sh`: mai lo schermo di chi lancia le prove). Il «primo piano» si sposta come
// lo sposta una persona: un altro programma prende il fuoco (una finestra di ImageMagick), poi lo riprende Reasonance.
//
// Che cosa si prova, sul binario vero e con il sistema vero:
// - la notifica compare solo se la finestra non è in primo piano, e dice le parole che la schermata le ha dato, ripulite;
// - il limite di frequenza (cinque al minuto, e la stessa chat non due volte di fila);
// - «non disturbare» è del sistema: con dunst in pausa la notifica aspetta, e Reasonance non la forza;
// - il clic (l'azione `default` che il demone manda): la finestra torna davanti e la chat della notifica si apre;
// - l'interruttore in Impostazioni → Voce e lettura.
// Il lato Rust è il cuore di queste prove. In fondo c'è anche un turno vero di Claude (la CLI vera col finto modello, senza
// account): la schermata chiede la notifica da sola, e il sistema la mostra con il nome del lavoro.
//
//   apps/desktop/e2e-tauri/notifiche-vere.sh        (da solo: display, bus, dunst e casa di prova)

const attiva = process.env.REASONANCE_E2E_NOTIFICHE === '1' && !!process.env.REASONANCE_E2E_HOME;
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/notifiche');

const out = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const dunst = (...args) => out('dunstctl', ...args);
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Le notifiche che dunst ha MOSTRATO, con le parole che ha ricevuto, in ordine: ogni volta che ne mostra una esegue
 * `logga.sh` (la regola `[logga]` del suo `dunstrc`), che ne annota titolo e testo. La cronologia di dunst non serve:
 * tiene solo le notifiche già chiuse.
 */
const LOG = process.env.NOTIFICHE_LOG;
function registrate() {
	if (!LOG || !existsSync(LOG)) return [];
	return readFileSync(LOG, 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((riga) => {
			const [titolo, testo = ''] = riga.split('\t');
			return { titolo, testo };
		});
}
const mostrate = () => Number(dunst('count', 'displayed'));
const inAttesa = () => Number(dunst('count', 'waiting'));

/** La finestra di Reasonance, e «un altro programma» (una finestra di ImageMagick, aperta da `notifiche-vere.sh`). */
const finestraApp = () =>
	out('xdotool', 'search', '--onlyvisible', '--class', 'reasonance').split('\n')[0];
const altroProgramma = () =>
	out('xdotool', 'search', '--name', 'Un altro programma').split('\n')[0];
async function dietro() {
	out('xdotool', 'windowfocus', altroProgramma());
	await pausa(700);
}
async function davanti() {
	out('xdotool', 'windowfocus', finestraApp());
	await pausa(700);
}
/** Chi ha il fuoco, in X: la finestra di Reasonance (senza un gestore di finestre, `windowfocus` lo dà a lei sola). */
const fuocoSuReasonance = () => {
	try {
		return out('xdotool', 'getwindowfocus') === finestraApp();
	} catch {
		return false;
	}
};
const foto = (nome) => {
	mkdirSync(FOTO, { recursive: true });
	execFileSync('import', ['-window', 'root', join(FOTO, `${nome}.png`)]);
};

/** La richiesta della schermata, come la manda `notifiche.ts`. */
const chiedi = (
	chat,
	titolo = 'Claude ha finito in Ciclofficina Rossi',
	testo = 'Fatto: 2 azioni, 1 file cambiato.'
) => invocaApp('notifica_sistema', { richiesta: { titolo, testo, chat } });

/** Una chat da riaprire con il clic: il titolo e il progetto che la persona vede. */
const chat = (id, titolo, domanda, cartella) => ({
	id,
	title: titolo,
	createdAt: Date.now() - 5_000,
	updatedAt: Date.now() - 5_000,
	projectDir: cartella,
	messages: [
		{
			id: `${id}-m1`,
			role: 'user',
			blocks: [{ kind: 'text', id: `${id}-b1`, role: 'user', sentences: [domanda], draft: '' }]
		}
	]
});

(attiva ? describe : describe.skip)('Notifiche del sistema (#355) — app vera, demone vero', () => {
	before(async () => {
		await azzeraChat();
		const casa = process.env.REASONANCE_E2E_HOME;
		await invocaApp('archivio_salva_chat', {
			chat: chat(
				'chat-aaaa',
				'Orari',
				'Metti gli orari nella pagina',
				join(casa, 'progetti', 'Ciclofficina Rossi')
			)
		});
		await invocaApp('archivio_salva_chat', {
			chat: chat(
				'chat-bbbb',
				'Prezzi',
				'Metti i prezzi delle riparazioni',
				join(casa, 'progetti', 'Ciclofficina Rossi')
			)
		});
		await browser.refresh();
		await campo();
		// la persona è in «Orari»: la si apre dall'elenco. All'avvio l'app riapre la chat che ricorda o la più nuova, cioè la
		// «Nuova chat» che si è creata dopo `azzeraChat` (se è arrivata prima del salvataggio) oppure «Prezzi»: con «Prezzi»
		// già aperta il clic sulla notifica di «Prezzi» non proverebbe niente (23/12/2026, come `preview-proxy.e2e.js`)
		await apriChat('Orari');
		dunst('close-all');
	});

	it('lo script che il plugin mette in ogni pagina passa i permessi: il browser interno dice «granted»', async () => {
		// il plugin sostituisce `Notification` della pagina e all'avvio chiede `is_permission_granted`: se la capability
		// non lo permettesse, ogni avvio lascerebbe un errore «not allowed» nella console e la risposta resterebbe «default»
		await browser.waitUntil(
			async () => (await browser.execute(() => window.Notification?.permission)) === 'granted',
			{ timeout: 10_000, timeoutMsg: 'Notification.permission non diventa «granted»' }
		);
	});

	it('l’interruttore «Notifiche del sistema» c’è, è acceso e si spegne', async () => {
		await impostazioni('Voce e lettura');
		const interruttore = await $(
			'dialog.impostazioni [role="switch"][aria-labelledby="notifiche-titolo"]'
		);
		await interruttore.waitForExist({ timeout: 10_000 });
		await expect(interruttore).toHaveAttribute('aria-checked', 'true');
		await interruttore.click();
		await expect(interruttore).toHaveAttribute('aria-checked', 'false');
		await browser.refresh();
		await impostazioni('Voce e lettura');
		const dopo = await $('dialog.impostazioni [role="switch"][aria-labelledby="notifiche-titolo"]');
		await expect(dopo).toHaveAttribute('aria-checked', 'false');
		await dopo.click();
		await expect(dopo).toHaveAttribute('aria-checked', 'true');
		await chiudiImpostazioni();
	});

	it('con Reasonance in primo piano il sistema non mostra niente', async () => {
		await davanti();
		expect(fuocoSuReasonance()).toBe(true);
		expect(await chiedi('chat-aaaa')).toBe('inPrimoPiano');
		await pausa(500);
		expect(registrate()).toEqual([]);
		expect(mostrate()).toBe(0);
	});

	it('con un altro programma davanti la notifica compare, con le parole giuste', async () => {
		await dietro();
		expect(fuocoSuReasonance()).toBe(false);
		expect(await chiedi('chat-aaaa')).toBe('mostrata');
		await browser.waitUntil(() => mostrate() === 1, {
			timeout: 5_000,
			timeoutMsg: 'dunst non mostra la notifica'
		});
		await browser.waitUntil(() => registrate().length === 1, { timeout: 5_000 });
		expect(registrate()).toEqual([
			{
				titolo: 'Claude ha finito in Ciclofficina Rossi',
				testo: 'Fatto: 2 azioni, 1 file cambiato.'
			}
		]);
		foto('10-notifica-vera-dunst');
	});

	it('i testi si ripuliscono: niente HTML, niente segni di direzione, una riga sola', async () => {
		await pausa(8_500); // la stessa chat non due volte di fila
		expect(
			await chiedi(
				'chat-aaaa',
				'Claude <b>ha</b> finito\n in‮ Orari',
				'Vedi <a href="https://truffa.example">qui</a>​\n\n ora'
			)
		).toBe('mostrata');
		await browser.waitUntil(() => registrate().length === 2, { timeout: 5_000 });
		const n = registrate()[1];
		expect(n.titolo).not.toMatch(/[<>‮\n]/);
		expect(n.testo).not.toMatch(/[<>​\n]/);
		expect(n.titolo).toBe('Claude bha/b finito in Orari');
		expect(n.testo).toBe('Vedi a href="https://truffa.example"qui/a ora');
	});

	it('la stessa chat non si avvisa due volte di fila', async () => {
		await pausa(8_500);
		expect(await chiedi('chat-bbbb')).toBe('mostrata');
		expect(await chiedi('chat-bbbb')).toBe('troppoPresto');
		await browser.waitUntil(() => registrate().length === 3, { timeout: 5_000 });
		await pausa(1_000);
		expect(registrate().length).toBe(3); // la seconda richiesta della stessa chat non è arrivata a dunst
	});

	it('il clic sulla notifica riporta la finestra davanti e apre la chat della notifica', async () => {
		dunst('close-all');
		const prima = registrate().length;
		// la persona è nella chat «Orari»; Reasonance resta dietro e arriva la notifica di «Prezzi»
		expect(
			await browser.execute(() => document.querySelector('#turni')?.textContent ?? '')
		).toContain('Metti gli orari');
		await davanti();
		await pausa(8_500);
		await dietro();
		expect(
			await chiedi(
				'chat-bbbb',
				'Claude ha finito in Ciclofficina Rossi',
				'Fatto: 1 azione, 1 file cambiato.'
			)
		).toBe('mostrata');
		await browser.waitUntil(() => mostrate() >= 1 && registrate().length === prima + 1, {
			timeout: 5_000
		});
		foto('11-prima-del-clic');
		expect(fuocoSuReasonance()).toBe(false);
		// il clic: dunst manda al plugin l'azione `default`
		dunst('action', '0');
		await browser.waitUntil(() => fuocoSuReasonance(), {
			timeout: 5_000,
			timeoutMsg:
				'dopo il clic Reasonance non è tornata davanti (su Wayland il sistema può negarlo; qui è X11)'
		});
		// e la schermata apre la chat della notifica
		await browser.waitUntil(
			async () =>
				(await browser.execute(() => document.querySelector('#turni')?.textContent ?? '')).includes(
					'Metti i prezzi delle riparazioni'
				),
			{ timeout: 10_000, timeoutMsg: 'la chat della notifica non si è aperta dopo il clic' }
		);
		expect(
			await browser.execute(() => document.querySelector('#turni')?.textContent ?? '')
		).not.toContain('Metti gli orari');
		foto('12-dopo-il-clic');
		// Reasonance è davanti: tornata in primo piano toglie le notifiche ancora esposte, e non ne manda di nuove
		await browser.waitUntil(() => mostrate() === 0, {
			timeout: 5_000,
			timeoutMsg: 'la notifica è rimasta esposta con Reasonance davanti'
		});
		expect(await chiedi('chat-aaaa')).toBe('inPrimoPiano');
	});

	it('«non disturbare» è del sistema: con dunst in pausa la notifica aspetta, e Reasonance non la forza', async () => {
		dunst('close-all');
		await pausa(8_500);
		await dietro();
		const primaDellaPausa = registrate().length;
		dunst('set-paused', 'true');
		try {
			expect(
				await chiedi(
					'chat-aaaa',
					"Claude si è fermato: limite d'uso",
					"In Ciclofficina Rossi. Riprova più tardi o scegli un'altra AI."
				)
			).toBe('mostrata');
			await pausa(1_500);
			expect(mostrate()).toBe(0); // in pausa non si vede
			expect(inAttesa()).toBe(1); // aspetta che la pausa finisca
		} finally {
			dunst('set-paused', 'false');
		}
		await browser.waitUntil(() => mostrate() === 1, {
			timeout: 5_000,
			timeoutMsg: 'finita la pausa la notifica non compare'
		});
		await browser.waitUntil(() => registrate().length === primaDellaPausa + 1, { timeout: 5_000 });
		expect(registrate()[primaDellaPausa]).toEqual({
			titolo: "Claude si è fermato: limite d'uso",
			testo: "In Ciclofficina Rossi. Riprova più tardi o scegli un'altra AI."
		});
		foto('13-limite-d-uso');
		await davanti();
	});

	it('non più di cinque al minuto', async () => {
		await davanti();
		dunst('close-all');
		await pausa(61_000); // il minuto del conto riparte da zero
		await dietro();
		const esiti = [];
		for (const i of [1, 2, 3, 4, 5, 6]) esiti.push(await chiedi(`chat-limite-${i}`));
		expect(esiti).toEqual([
			'mostrata',
			'mostrata',
			'mostrata',
			'mostrata',
			'mostrata',
			'troppoPresto'
		]);
		await davanti();
	});

	it('un turno vero di Claude (col finto modello): a finestra dietro, la schermata chiede e il sistema mostra', async function () {
		this.timeout(300_000);
		if (spawnSync('which', ['claude'], { stdio: 'ignore' }).status !== 0) return this.skip();
		await pausa(61_000); // il minuto del conto riparte da zero
		// il finto modello (nessun account). Prima lo chiudeva `timeout 280` e basta: la prova finiva, lui restava acceso sulla
		// porta per minuti, e la prova dopo (`ripristino.e2e.js`) parlava con lui invece che col suo (#380). Ora si spegne qui.
		const finto = await avviaFinto('modello');
		try {
			await azzeraChat();
			await campo();
			await conClaude();
			const prima = registrate().length;
			await davanti();
			const c = await campo();
			await c.setValue('hi');
			await (await $('button[aria-label="Invia"]')).click();
			await confermaCartella();
			// la persona passa a un altro programma mentre Claude lavora
			await dietro();
			await browser.waitUntil(() => registrate().length === prima + 1, {
				timeout: 150_000,
				timeoutMsg:
					"a fine turno la schermata non ha chiesto la notifica, o il sistema non l'ha mostrata"
			});
			const progetto = String(
				await (await $('.testata__progetto')).getProperty('textContent')
			).trim();
			const n = registrate()[prima];
			// se l'agente è finito con un errore, il perché si vede nella chat: lo si scrive nel registro della prova
			const scheda = await $$('#turni .errore-scheda');
			if (scheda.length)
				console.log(
					`[notifiche] l'agente ha dato un errore: ${String(
						await scheda[0].getProperty('textContent')
					)
						.replace(/\s+/g, ' ')
						.trim()}`
				);
			expect(n.titolo).toBe(`Claude ha finito in ${progetto}`);
			expect(n.testo).toBe('La risposta è pronta.');
			foto('14-turno-vero');
		} finally {
			await davanti();
			dunst('close-all');
			await finto.ferma();
		}
	});
});
