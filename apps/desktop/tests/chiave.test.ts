import { describe, expect, test } from 'vitest';
import {
	bloccoDellaRichiesta,
	chiaveRiaperta,
	chiaviAperte,
	eLaRichiestaDiUnaChiave,
	indirizzoInParole,
	tipoDiErrore,
	statoDellaChiusura,
	statoDopoIlSalvataggio,
	type RichiestaChiave
} from '../src/lib/chat/chiave';
import { linea } from '../src/lib/chat/linea';
import type { ChiaveUiBlock, UiMessage } from '../src/lib/chat/types';
import { m } from '../src/lib/paraglide/messages.js';

// La chiave che l'AI chiede (#398): la logica, senza interfaccia. Il lato Rust (`chiavi.rs`) ha le sue prove; la schermata ha `e2e/chiavi.spec.ts`.

const RICHIESTA: RichiestaChiave = {
	id: 'r1',
	sessione: 's1',
	nome: 'STRIPE_SECRET_KEY',
	scopo: 'Serve per far pagare con la carta.',
	dove: 'https://dashboard.stripe.com/apikeys',
	esiste: false,
	tracciato: false,
	minuti: 25
};
const blocco = (extra: Partial<ChiaveUiBlock> = {}): ChiaveUiBlock => ({
	...bloccoDellaRichiesta(RICHIESTA, 'b1', 1_000),
	...extra
});

describe('il passo dello strumento: lo riconosco nel flusso di ogni CLI', () => {
	test('Claude Code: mcp__reasonance-browser__ask_secret', () => {
		expect(eLaRichiestaDiUnaChiave('mcp__reasonance-browser__ask_secret', { name: 'K' })).toBe(
			true
		);
	});
	test('opencode: reasonance-browser_ask_secret', () => {
		expect(eLaRichiestaDiUnaChiave('reasonance-browser_ask_secret', {})).toBe(true);
	});
	test('Codex: mcp_tool_call con il server e lo strumento nell’input', () => {
		expect(
			eLaRichiestaDiUnaChiave('mcp_tool_call', {
				type: 'mcp_tool_call',
				server: 'reasonance-browser',
				tool: 'ask_secret',
				arguments: { name: 'K', purpose: 'x' }
			})
		).toBe(true);
		// il dialetto che non dice il server (il nome dello strumento basta se non c'è un altro server)
		expect(eLaRichiestaDiUnaChiave('mcp_tool_call', { tool: 'ask_secret' })).toBe(true);
	});
	test('Antigravity: call_mcp_tool con ToolName', () => {
		expect(eLaRichiestaDiUnaChiave('call_mcp_tool', { ToolName: 'ask_secret' })).toBe(true);
	});
	test('le forme vere: Codex dice `reasonance_browser` (la chiave della config), Antigravity `reasonance_reasonance-browser` (il plugin davanti)', () => {
		// dal flusso vero di Codex (rollout del 27/12/2026): "server":"reasonance_browser", e il modello lo vede come mcp__reasonance_browser__ask_secret
		expect(
			eLaRichiestaDiUnaChiave('mcp_tool_call', {
				type: 'mcp_tool_call',
				server: 'reasonance_browser',
				tool: 'ask_secret',
				arguments: { name: 'K', purpose: 'x' }
			})
		).toBe(true);
		expect(eLaRichiestaDiUnaChiave('mcp__reasonance_browser__ask_secret', {})).toBe(true);
		// Antigravity, dalla sua fixture (`tests/fixtures/azioni/antigravity.jsonl`): ServerName «reasonance_reasonance-browser»
		expect(
			eLaRichiestaDiUnaChiave('call_mcp_tool', {
				ServerName: 'reasonance_reasonance-browser',
				ToolName: 'ask_secret',
				Arguments: {}
			})
		).toBe(true);
		// il server di qualcun altro, anche con un nome che gli somiglia, no
		for (const server of ['reasonance-browser-finto', 'altro_reasonance_browser', '1password'])
			expect(eLaRichiestaDiUnaChiave('mcp_tool_call', { server, tool: 'ask_secret' }), server).toBe(
				false
			);
	});
	test('lo stesso nome di un altro server MCP (un gestore di password) non è questo', () => {
		expect(eLaRichiestaDiUnaChiave('mcp__1password__ask_secret', {})).toBe(false);
		expect(
			eLaRichiestaDiUnaChiave('mcp_tool_call', { server: '1password', tool: 'ask_secret' })
		).toBe(false);
		expect(eLaRichiestaDiUnaChiave('ask_secret', {})).toBe(false);
	});
	test('gli altri strumenti di Reasonance e delle CLI non lo sono', () => {
		for (const n of [
			'mcp__reasonance-browser__browser_snapshot',
			'Bash',
			'reasonance-browser_browser_click',
			'mcp_tool_call'
		])
			expect(eLaRichiestaDiUnaChiave(n, {}), n).toBe(false);
	});
});

describe('il blocco della richiesta', () => {
	test('nasce aperto, con ciò che dice il lato Rust, e senza un valore', () => {
		const b = blocco();
		expect(b).toMatchObject({
			kind: 'chiave',
			richiesta: 'r1',
			nome: 'STRIPE_SECRET_KEY',
			esiste: false,
			tracciato: false,
			minuti: 25,
			stato: 'aperta',
			at: 1_000
		});
		// nessun campo che possa portare un valore
		expect(Object.keys(b).sort()).toEqual(
			[
				'at',
				'dove',
				'esiste',
				'id',
				'kind',
				'minuti',
				'nome',
				'richiesta',
				'scopo',
				'stato',
				'tracciato'
			].sort()
		);
	});
	test('senza «dove» il blocco non ne ha uno', () => {
		expect('dove' in bloccoDellaRichiesta({ ...RICHIESTA, dove: null }, 'b', 0)).toBe(false);
	});
	test('i minuti che mancano o sono zero sono 25', () => {
		expect(bloccoDellaRichiesta({ ...RICHIESTA, minuti: 0 }, 'b', 0).minuti).toBe(25);
	});
	test('dopo «Salva» è «sostituita» se nel .env c’era già la variabile', () => {
		expect(statoDopoIlSalvataggio(blocco())).toBe('salvata');
		expect(statoDopoIlSalvataggio(blocco({ esiste: true }))).toBe('sostituita');
	});
	test('una carta alla volta: la prima aperta è quella che si vede', () => {
		const a = blocco({ id: 'a' });
		const b = blocco({ id: 'b' });
		expect(chiaviAperte([a, b]).map((x) => x.id)).toEqual(['a', 'b']);
		expect(chiaviAperte([{ ...a, stato: 'salvata' }, b]).map((x) => x.id)).toEqual(['b']);
	});
});

describe('una richiesta che si chiude senza la persona', () => {
	test('il lato Rust dice perché', () => {
		expect(statoDellaChiusura(blocco(), { id: 'r1', motivo: 'scaduta' }, 1_001)).toBe('scaduta');
		expect(statoDellaChiusura(blocco(), { id: 'r1', motivo: 'chiusa' }, 1_000 + 25 * 60_000)).toBe(
			'ferma'
		);
	});
	test('senza il motivo si guarda il tempo: ai minuti, scaduta; prima, la CLI se n’è andata', () => {
		expect(statoDellaChiusura(blocco(), { id: 'r1' }, 1_000 + 25 * 60_000)).toBe('scaduta');
		expect(statoDellaChiusura(blocco(), { id: 'r1' }, 1_000 + 3 * 60_000)).toBe('ferma');
	});
});

describe('la chat si riapre', () => {
	test('una richiesta rimasta aperta non c’è più: la chiave non è stata salvata', () => {
		const b = chiaveRiaperta(blocco());
		expect(b.stato).toBe('ferma');
		expect('richiesta' in b).toBe(false);
	});
	test('una già chiusa resta com’è (la riga), senza l’id della richiesta', () => {
		const b = chiaveRiaperta(blocco({ stato: 'salvata', ignorato: true }));
		expect(b).toMatchObject({ stato: 'salvata', ignorato: true });
		expect('richiesta' in b).toBe(false);
	});
});

describe('l’indirizzo nella carta', () => {
	test('senza https:// e senza la barra finale', () => {
		expect(indirizzoInParole('https://dashboard.stripe.com/apikeys')).toBe(
			'dashboard.stripe.com/apikeys'
		);
		expect(indirizzoInParole('http://resend.com/')).toBe('resend.com');
	});
});

describe('il punto della linea aspetta una chiave', () => {
	const domanda = (at: number): UiMessage => ({
		id: 'd1',
		role: 'user',
		at,
		blocks: [{ kind: 'text', id: 't', role: 'user', sentences: ['Fai pagare'], draft: '' }]
	});
	const risposta = (b: ChiaveUiBlock): UiMessage => ({
		id: 'r1',
		role: 'assistant',
		at: 2_000,
		blocks: [b]
	});
	test('con la carta aperta il punto in corso aspetta una chiave', () => {
		const [p] = linea([domanda(1_000), risposta(blocco())], { inCorso: true });
		expect(p).toMatchObject({ esito: 'in-corso', aspettaChiave: true });
	});
	test('chiusa la carta il punto è di nuovo solo in corso', () => {
		const [p] = linea([domanda(1_000), risposta(blocco({ stato: 'salvata' }))], { inCorso: true });
		expect(p?.esito).toBe('in-corso');
		expect(p?.aspettaChiave).toBeUndefined();
	});
	test('a turno finito non aspetta niente', () => {
		const [p] = linea([domanda(1_000), risposta(blocco({ stato: 'ferma' }))], { inCorso: false });
		expect(p?.aspettaChiave).toBeUndefined();
	});
});

describe('le parole: il valore non ha un posto nelle frasi', () => {
	test('nessuna frase della chiave ha un parametro per il valore', () => {
		const frasi = [
			m.chiave_chi({ nome: 'Claude', nome_chiave: 'K' }),
			m.chiave_annuncio_arrivo({ nome: 'Claude', nome_chiave: 'K', perche: 'Serve.' }),
			m.chiave_annuncio_salvata({ nome: 'Claude', nome_chiave: 'K' }),
			m.chiave_annuncio_salvata_gitignore({ nome: 'Claude', nome_chiave: 'K' }),
			m.chiave_annuncio_salvata_tracciato({ nome: 'Claude', nome_chiave: 'K' }),
			m.chiave_annuncio_sostituita({ nome: 'Claude', nome_chiave: 'K' }),
			m.chiave_annuncio_sostituita_non_ignorato({ nome: 'Claude', nome_chiave: 'K' }),
			m.chiave_annuncio_non_data({ nome: 'Claude', nome_chiave: 'K' }),
			m.chiave_annuncio_ferma({ nome_chiave: 'K' }),
			m.chiave_annuncio_scaduta({ nome: 'Claude', nome_chiave: 'K', minuti: 25 })
		];
		for (const f of frasi) expect(f).not.toMatch(/\{|\}|sk_/);
	});
	test('le tre frasi dei casi limite (27/12): ognuna dice il suo caso, e nessuna è «chiave_errore»', () => {
		const env = '.env';
		const valore = m.chiave_errore_valore({ env });
		const apice = m.chiave_errore_apice({ env });
		// `attenzione` è il segno che dice alla carta dove comincia la parte in rosso: nel testo non si vede
		const nonIgnorato = m.chiave_salvata_non_ignorato({
			nome_chiave: 'K',
			env,
			gitignore: '.gitignore',
			attenzione: ''
		});
		const sostituitaNonIgnorato = m.chiave_sostituita_non_ignorato({
			nome_chiave: 'K',
			env,
			gitignore: '.gitignore',
			attenzione: ''
		});
		expect(valore).toBe(
			'Non posso salvare questa chiave in un file .env senza alterarne alcuni caratteri. È ancora nel campo.'
		);
		expect(apice).toBe(
			'Non ho salvato la chiave né modificato .env. Nel file c’è un valore senza virgoletta di chiusura. La chiave è ancora nel campo.'
		);
		expect(nonIgnorato).toBe(
			'K salvata in .env. Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit.'
		);
		expect(m.chiave_annuncio_salvata_non_ignorato({ nome: 'Claude', nome_chiave: 'K' })).toContain(
			'La chiave potrebbe finire in un commit. Claude riprende.'
		);
		// la chiave sostituita con il `.gitignore` che non si è potuto aggiornare dice lo stesso rischio, in ogni sua forma (2º giro, 27/12)
		expect(sostituitaNonIgnorato).toBe(
			'K sostituita in .env. Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit.'
		);
		expect(m.chiave_annuncio_sostituita_non_ignorato({ nome: 'Claude', nome_chiave: 'K' })).toBe(
			'K sostituita in .env. Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit. Claude riprende.'
		);
		for (const f of [valore, apice, nonIgnorato, sostituitaNonIgnorato])
			expect(f).not.toBe(m.chiave_errore({ env }));
		// i due errori e la scrittura che non riesce per altro: ognuno la sua frase
		expect(tipoDiErrore('value-not-writable')).toBe('valore');
		expect(tipoDiErrore('env-unclosed-quote')).toBe('apice');
		expect(tipoDiErrore('Permission denied (os error 13)')).toBe('scrittura');
	});
	test('la frase della scadenza dice i minuti che passa l’app', () => {
		expect(m.chiave_annuncio_scaduta({ nome: 'Claude', nome_chiave: 'K', minuti: 25 })).toBe(
			'Nessuna risposta in 25 minuti. Claude continua senza K.'
		);
	});
});
