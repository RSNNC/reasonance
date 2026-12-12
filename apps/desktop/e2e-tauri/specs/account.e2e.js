import { browser, expect } from '@wdio/globals';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { invocaApp } from '../aiuti.js';

// #373 — gli account della stessa AI sull'app VERA, con Claude e Codex veri SENZA accesso (casa di prova vuota, come
// `collega.e2e.js`). Non si fa nessun accesso e non si spende niente: si provano i comandi del lato Rust (`profili.rs`) con
// le CLI vere, e che la variabile di ricetta (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) arrivi davvero alla CLI, cartella per
// cartella. La cartella degli account è quella di prova (`REASONANCE_PROFILI_DIR`, wdio.conf.js): gli account veri di chi
// lancia la prova non si toccano mai.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) BROWSER=/bin/true REASONANCE_E2E_COLLEGA=1 pnpm -C apps/desktop test:tauri \
//     --spec e2e-tauri/specs/account.e2e.js
//
// Con gli account veri (due account Claude collegati) la prova è un'altra, e la lancia chi li ha: `docs/handoff` →
// «Prove con account veri», #373.

const attiva = process.env.REASONANCE_E2E_COLLEGA === '1';
const RADICE = process.env.REASONANCE_PROFILI_DIR;

const rifiuta = async (cmd, args) => {
	try {
		await invocaApp(cmd, args);
	} catch (e) {
		return String(e.message);
	}
	throw new Error(`${cmd} doveva rifiutare`);
};

/** Lancia il login di una CLI su un account, aspetta il link vero e annulla: nessun accesso viene completato. */
async function linkDelLogin(cli, metodo, profile) {
	return browser.execute(
		async (cli, metodo, profile) => {
			const eventi = [];
			const t = window.__TAURI_INTERNALS__;
			// i messaggi di un canale arrivano in una busta `{ index, message }` (e `{ end }` alla fine)
			const canale = t.transformCallback((m) => m && 'message' in m && eventi.push(m.message));
			const id = await t.invoke('cli_login_start', {
				cli,
				method: metodo,
				...(profile ? { profile } : {}),
				onEvent: `__CHANNEL__:${canale}`
			});
			const fine = Date.now() + 20_000; // sotto i 30 s che WebDriver dà a uno script
			while (!eventi.some((e) => e.kind === 'link') && Date.now() < fine)
				await new Promise((ok) => setTimeout(ok, 200));
			await t.invoke('cli_login_cancel', { id });
			await new Promise((ok) => setTimeout(ok, 800));
			return eventi;
		},
		cli,
		metodo,
		profile ?? null
	);
}

(attiva ? describe : describe.skip)(
	'Account della stessa AI — app vera, CLI senza accesso (#373)',
	() => {
		let a;
		let b;

		it('la cartella degli account è quella di prova, e all’inizio non c’è nessun account aggiunto', async () => {
			expect(!!RADICE).toBe(true); // wdio.conf.js deve dare una cartella di prova
			expect(await invocaApp('cli_profili', { cli: 'claude' })).toEqual({
				base: null,
				profili: []
			});
			expect(await invocaApp('cli_profili', { cli: 'codex' })).toEqual({ base: null, profili: [] });
		});

		it('si aggiungono due account di Claude: due cartelle, solo di chi le usa, e i numeri di serie 2 e 3', async () => {
			a = await invocaApp('cli_profilo_nuovo', { cli: 'claude' });
			b = await invocaApp('cli_profilo_nuovo', { cli: 'claude' });
			expect(a.id).toMatch(/^p-[0-9a-f]{8}$/);
			expect(b.id).not.toBe(a.id);
			expect([a.numero, b.numero]).toEqual([2, 3]);
			for (const p of [a, b]) {
				const dir = join(RADICE, 'claude', p.id);
				expect(existsSync(dir)).toBe(true);
				// il login sta lì dentro: la cartella è solo di chi la usa (0700)
				expect(statSync(dir).mode & 0o777).toBe(0o700);
			}
			expect(existsSync(join(RADICE, 'profili.json'))).toBe(true);
		});

		it('Claude vera, senza accesso: ogni account risponde «non collegato» nella SUA cartella e scrive solo lì', async () => {
			const x = await invocaApp('cli_access', { cli: 'claude', profile: a.id });
			expect(x.ready).toBe(false);
			// la CLI ha lavorato nella cartella di `a` (ci ha scritto il suo `.claude.json`), non in quella di `b`
			expect(existsSync(join(RADICE, 'claude', a.id, '.claude.json'))).toBe(true);
			expect(readdirSync(join(RADICE, 'claude', b.id))).toEqual([]);
			const y = await invocaApp('cli_access', { cli: 'claude', profile: b.id });
			expect(y.ready).toBe(false);
			expect(existsSync(join(RADICE, 'claude', b.id, '.claude.json'))).toBe(true);
			// senza accesso la CLI non dice chi è
			expect(await invocaApp('cli_account', { cli: 'claude', profile: a.id })).toBeNull();
		});

		it('il login di un account lancia `claude auth login` nella sua cartella: arriva il link vero', async () => {
			const eventi = await linkDelLogin('claude', 'abbonamento', b.id);
			const link = eventi.find((e) => e.kind === 'link');
			if (!link) console.log('eventi del login:', JSON.stringify(eventi));
			expect(!!link).toBe(true);
			expect(link.url).toMatch(/^https:\/\//);
			expect(eventi.some((e) => e.kind === 'codeRequested')).toBe(true);
			// annullato: nessun accesso è stato fatto
			const dopo = await invocaApp('cli_access', { cli: 'claude', profile: b.id });
			expect(dopo.ready).toBe(false);
		});

		it('Codex: l’account ha la sua cartella, il login parte lì e dà il link; nessun accesso completato', async () => {
			const c = await invocaApp('cli_profilo_nuovo', { cli: 'codex' });
			expect(existsSync(join(RADICE, 'codex', c.id))).toBe(true);
			expect((await invocaApp('cli_access', { cli: 'codex', profile: c.id })).ready).toBe(false);
			// Codex non dice chi è l'account: nessuna lettura, nessun file suo aperto
			expect(await invocaApp('cli_account', { cli: 'codex', profile: c.id })).toBeNull();
			const eventi = await linkDelLogin('codex', 'chatgpt', c.id);
			const linkCodex = eventi.find((e) => e.kind === 'link');
			if (!linkCodex) console.log('eventi del login di Codex:', JSON.stringify(eventi));
			expect(linkCodex?.url).toMatch(/^https:\/\//);
			expect((await invocaApp('cli_access', { cli: 'codex', profile: c.id })).ready).toBe(false);
			await invocaApp('cli_profilo_togli', { cli: 'codex', profile: c.id });
			expect(existsSync(join(RADICE, 'codex', c.id))).toBe(false);
		});

		it('il nome: si dà, non può essere uguale a un altro, e torna al nome di serie', async () => {
			await invocaApp('cli_profilo_nome', { cli: 'claude', profile: a.id, nome: '  Lavoro  ' });
			const e = await invocaApp('cli_profili', { cli: 'claude' });
			expect(e.profili.find((p) => p.id === a.id).nome).toBe('Lavoro');
			expect(
				await rifiuta('cli_profilo_nome', { cli: 'claude', profile: b.id, nome: 'lavoro' })
			).toContain('già così');
			expect(
				await rifiuta('cli_profilo_nome', { cli: 'claude', profile: b.id, nome: '   ' })
			).toContain('vuoto');
			await invocaApp('cli_profilo_nome', { cli: 'claude', profile: a.id });
			expect(
				(await invocaApp('cli_profili', { cli: 'claude' })).profili.find((p) => p.id === a.id).nome
			).toBeNull();
		});

		it('i comandi non si fidano della pagina: né un percorso, né un account che non c’è, né una AI senza account', async () => {
			for (const profile of ['../..', '/etc', 'p-../../ab', 'P-0123ABCD'])
				expect(await rifiuta('cli_access', { cli: 'claude', profile })).toContain('non valido');
			expect(await rifiuta('cli_access', { cli: 'claude', profile: 'p-00000000' })).toContain(
				"non c'è più"
			);
			// l'account di una AI non vale per un'altra
			expect(await rifiuta('cli_access', { cli: 'codex', profile: b.id })).toContain("non c'è più");
			// le altre CLI non hanno account: la loro cartella non è verificata
			for (const cli of ['antigravity', 'qwen', 'opencode', 'qoder'])
				expect(await rifiuta('cli_profilo_nuovo', { cli })).toContain('puoi usare un solo account');
			expect(await rifiuta('cli_profilo_togli', { cli: 'claude', profile: '../x' })).toContain(
				'non valido'
			);
			// il terminale non si usa per un account aggiunto (non eredita la sua cartella)
			expect(
				await rifiuta('cli_login_terminal', { cli: 'claude', method: 'abbonamento', profile: a.id })
			).toContain('terminale');
		});

		it('si toglie un account: la sua cartella se ne va con il login, gli altri restano', async () => {
			await invocaApp('cli_profilo_togli', { cli: 'claude', profile: a.id });
			expect(existsSync(join(RADICE, 'claude', a.id))).toBe(false);
			expect(existsSync(join(RADICE, 'claude', b.id))).toBe(true);
			expect((await invocaApp('cli_profili', { cli: 'claude' })).profili.map((p) => p.id)).toEqual([
				b.id
			]);
			expect(await rifiuta('cli_profilo_togli', { cli: 'claude', profile: a.id })).toContain(
				"non c'è più"
			);
			// un account tolto non si usa più, mai un ripiego su un altro
			expect(await rifiuta('cli_access', { cli: 'claude', profile: a.id })).toContain(
				"non c'è più"
			);
			await invocaApp('cli_profilo_togli', { cli: 'claude', profile: b.id });
			expect(readdirSync(join(RADICE, 'claude'))).toEqual([]);
		});
	}
);
