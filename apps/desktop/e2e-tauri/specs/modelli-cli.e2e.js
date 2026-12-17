import { $, $$, browser, expect } from '@wdio/globals';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
	azzeraChat,
	campo,
	chatInArchivio,
	confermaCartella,
	invocaApp,
	modelloNelMenu,
	perTesto,
	aspettaAi
} from '../aiuti.js';

// #350 — i modelli di ogni CLI, chiesti a lei (`cli_models`), e il cambio di modello con Codex sull'app VERA.
//
// La prima prova non spende niente: nessun messaggio ai modelli. La seconda manda due messaggi brevi con l'account
// ChatGPT di chi la lancia, quindi gira solo a richiesta:
//    REASONANCE_E2E_CODEX=1 pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/modelli-cli.e2e.js

const BINARIO = { qoder: 'qodercli', antigravity: 'agy' };
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test');
mkdirSync(FOTO, { recursive: true });
const sulPath = (cli) =>
	spawnSync(process.platform === 'win32' ? 'where' : 'which', [BINARIO[cli] ?? cli], {
		stdio: 'ignore'
	}).status === 0;
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

/** Il file in cui Codex scrive la conversazione (`~/.codex/sessions/AAAA/MM/GG/rollout-…-<id>.jsonl`). */
function rolloutDi(id) {
	const cerca = (dir) => {
		for (const nome of readdirSync(dir)) {
			const p = join(dir, nome);
			if (statSync(p).isDirectory()) {
				const t = cerca(p);
				if (t) return t;
			} else if (nome.endsWith(`${id}.jsonl`)) return p;
		}
		return null;
	};
	return cerca(join(homedir(), '.codex', 'sessions'));
}
/** Il modello di ogni turno, come l'ha scritto Codex. */
const modelliDeiTurni = (file) =>
	readFileSync(file, 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l))
		.filter((r) => r.type === 'turn_context')
		.map((r) => r.payload.model);

describe('I modelli di ogni CLI (#350)', () => {
	it('ogni CLI pronta dice i suoi modelli, e il menu di Claude mostra quelli', async () => {
		await azzeraChat();
		await campo();
		if (sulPath('claude')) {
			const detti = await invocaApp('cli_models', { cli: 'claude' });
			// la voce `default` (Automatico) la dice anche la CLI, dal 16/12/2026 (#417): porta i livelli di ragionamento di Automatico e non è un modello
			// del menu (`automatico: true`); Automatico lo aggiunge il menu
			expect(detti.filter((m) => m.id === 'default').every((m) => m.automatico === true)).toBe(
				true
			);
			const claude = detti.filter((m) => !m.automatico);
			const ids = claude.map((m) => m.id);
			for (const alias of ['opus', 'sonnet', 'haiku']) expect(ids).toContain(alias);
			expect(ids).not.toContain('default');
			// il menu della frase della home ha Automatico e i nomi che ha detto la CLI, nell'ordine
			// l'elenco arriva qualche secondo dopo l'avvio (la sonda dell'app lancia claude coi suoi hook): si aspetta.
			// Il menu si riapre se intanto si è chiuso: qui si prova l'elenco, non quanto resta aperto un menu all'avvio
			// (04/11/2026, suite completa: il menu c'era già chiuso, senza nessuna voce). E si chiude e si riapre se l'elenco non è
			// ancora quello giusto: a menu aperto le righe restano ferme e ciò che arriva dopo si vede alla riapertura (bfaec23, voluto).
			const attese = ['Automatico', ...claude.map((m) => m.nome)];
			let pillole = [];
			let riaperture = 0;
			await browser
				.waitUntil(
					async () => {
						if (!(await $('#menu-ai').isDisplayed())) {
							riaperture += 1;
							await (await $$('.conversazione__dove .testata__scelta'))[1].click();
						}
						pillole = [];
						for (const p of await $$('#menu-ai [aria-label="Modelli di Claude"] [role=radio]'))
							pillole.push(await testo(p));
						if (pillole.join('|') === attese.join('|')) return true;
						await browser.keys('Escape');
						return false;
					},
					{ timeout: 30_000, interval: 1000 }
				)
				.catch(async () => {
					await browser.saveScreenshot(join(FOTO, 'modelli-cli-errore.png'));
					throw new Error(
						`menu di Claude: ${pillole.join(' | ')} — attesi: ${attese.join(' | ')} (riaperto ${riaperture} volte)`
					);
				});
			// quante volte si è dovuto riaprire: se succede sempre, è un difetto dell'app da guardare
			console.log(`[modelli-cli] menu riaperto ${riaperture - 1} volte`);
			await browser.keys('Escape');
		}
		if (sulPath('codex'))
			expect((await invocaApp('cli_models', { cli: 'codex' })).length).toBeGreaterThan(0);
		if (sulPath('opencode'))
			for (const m of await invocaApp('cli_models', { cli: 'opencode' }))
				expect(m.id).toContain('/');
		// senza un elenco: solo Automatico
		for (const cli of ['antigravity', 'qwen'])
			if (sulPath(cli)) expect(await invocaApp('cli_models', { cli })).toEqual([]);
	});

	const conCodex = process.env.REASONANCE_E2E_CODEX && sulPath('codex') ? it : it.skip;
	conCodex(
		'Codex: Automatico → un altro modello nella stessa conversazione (due messaggi)',
		async function () {
			// un turno di Codex dura circa un minuto (04/11/2026): i 120 s di serie non bastano per due
			this.timeout(420_000);
			await azzeraChat();
			await campo();
			const modelli = await invocaApp('cli_models', { cli: 'codex' });
			// la chat nuova con Codex, Automatico
			await (await $$('.conversazione__dove .testata__scelta'))[1].click();
			await (await perTesto('#menu-ai .menu__voce b', 'Codex')).click();
			await aspettaAi('Codex', {
				timeout: 10_000
			});

			const invia = async (frase) => {
				const c = await campo();
				await c.setValue(frase);
				await (await $('button[aria-label="Invia"]')).click();
			};
			const risposta = async (n) => {
				await browser.waitUntil(
					async () => {
						if ((await $$('#turni .errore-scheda')).length > 0)
							throw new Error(
								`Codex si è fermato: ${await testo(await $('#turni .errore-scheda'))}`
							);
						return (
							(await $$('#turni .turno__risposta .md')).length >= n &&
							(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'false'
						);
					},
					{
						timeout: 180_000,
						interval: 1000,
						timeoutMsg: `la risposta ${n} di Codex non è arrivata`
					}
				);
				return testo((await $$('#turni .turno__risposta .md'))[n - 1]);
			};

			await invia('Ricorda la parola in codice «lampone-7». Rispondi solo: OK');
			await confermaCartella();
			await risposta(1);
			const [chat] = await chatInArchivio();
			const file = rolloutDi(chat.sessionId);
			expect(file).toBeTruthy();
			const primo = modelliDeiTurni(file)[0];
			// un modello dell'elenco diverso da quello che ha risposto
			const altro = modelli.find((m) => m.id !== primo);

			// «Chi lavora con te» si apre dall'AI della testata (disegno «La linea del lavoro»), come in cambio-modello
			const tasto = (await $$('.conversazione__dove .testata__scelta'))[1];
			await tasto.waitForClickable({ timeout: 10_000 });
			await tasto.click();
			await (await modelloNelMenu('Codex', altro.nome)).click();
			await invia('Qual era la parola in codice? Rispondi solo con quella, senza virgolette.');
			const seconda = await risposta(2);
			expect(seconda.toLowerCase()).toContain('lampone-7');
			expect(await testo(await $('.evento-riga--modello'))).toBe(`Da qui risponde ${altro.nome}`);

			// stessa conversazione di Codex (stesso file), e il secondo turno col modello scelto
			const [dopo] = await chatInArchivio();
			expect(dopo.sessionId).toBe(chat.sessionId);
			const turni = modelliDeiTurni(file);
			expect(turni.at(-1)).toBe(altro.id);
			expect(dopo.modelSel).toEqual({ channel: 'cli', cli: 'codex', model: altro.id });
		}
	);
});
