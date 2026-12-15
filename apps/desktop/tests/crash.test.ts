import { beforeEach, expect, test } from 'vitest';
import { crash, indirizzoSegnala, leggiCrashPrecedente, type Crash } from '../src/lib/crash.svelte';
import { registra, registro, svuotaRegistro } from '../src/lib/registro.svelte';

/**
 * Il crash dell'ultima volta (#414): alla riapertura il crash che il lato Rust ha lasciato (`crash.rs`) diventa una riga
 * del registro all'ora del crash, e «Segnala» apre una issue già scritta che la persona legge e manda lei.
 */
const CRASH: Crash = {
	quando: Date.UTC(2026, 11, 12, 12, 36),
	messaggio: 'there is no reactor running, must be called from the context of a Tokio 1.x runtime',
	posto: 'src/api_transport/session.rs:227:18',
	thread: 'main',
	versione: '2.1.0',
	sistema: 'linux x86_64',
	chiusa: true
};

beforeEach(() => {
	svuotaRegistro();
	crash.ultimo = null;
	crash.idRiga = null;
});

test('il crash diventa una riga d’errore del registro, all’ora del crash, con che cosa e dove', async () => {
	const c = await leggiCrashPrecedente(async () => CRASH);
	expect(c).toEqual(CRASH);
	expect(crash.ultimo).toEqual(CRASH);
	const riga = registro.find((v) => v.id === crash.idRiga);
	expect(riga?.livello).toBe('errore');
	expect(riga?.quando).toBe(CRASH.quando);
	expect(riga?.testo).toBe('Reasonance si è chiusa per un errore.');
	expect(riga?.dettaglio).toContain('there is no reactor running');
	expect(riga?.dettaglio).toContain('at src/api_transport/session.rs:227:18');
	expect(riga?.dettaglio).toContain('reasonance 2.1.0 · linux x86_64');
});

test('un panico che non ha chiuso l’app lo dice diverso', async () => {
	await leggiCrashPrecedente(async () => ({
		...CRASH,
		thread: 'tokio-runtime-worker',
		chiusa: false
	}));
	expect(registro.find((v) => v.id === crash.idRiga)?.testo).toBe(
		'Reasonance ha avuto un errore interno ed è rimasta aperta.'
	);
});

test('nessun crash, o una risposta che non è un crash, o il lato Rust che non risponde: niente', async () => {
	expect(await leggiCrashPrecedente(async () => null)).toBeNull();
	expect(await leggiCrashPrecedente(async () => ({ quando: 'ieri' }))).toBeNull();
	expect(
		await leggiCrashPrecedente(async () => {
			throw new Error('comando sconosciuto');
		})
	).toBeNull();
	expect(registro).toHaveLength(0);
	expect(crash.ultimo).toBeNull();
});

test('«Segnala»: issues/new con titolo e corpo già scritti, le righe di prima pulite dai segreti, mai quelle dopo', async () => {
	const chiave = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij0123';
	registra('Lumo (Proton)', 'Lumo (Proton) avviato.', `chiave ${chiave}`);
	registro.at(-1)!.quando = CRASH.quando - 1000;
	await leggiCrashPrecedente(async () => CRASH);
	registra('Reasonance', 'Una riga di dopo la riapertura.');

	const u = new URL(indirizzoSegnala(CRASH));
	expect(`${u.origin}${u.pathname}`).toBe('https://github.com/RSNNC/reasonance/issues/new');
	expect(u.searchParams.get('labels')).toBe('crash');
	expect(u.searchParams.get('title')).toBe(
		'Errore di Reasonance 2.1.0: there is no reactor running, must be called from the context of a Tokio 1.x…'
	);
	const corpo = u.searchParams.get('body')!;
	expect(corpo).toContain('there is no reactor running');
	expect(corpo).toContain('Lumo (Proton) avviato.');
	expect(corpo).toContain('app closed: yes');
	expect(corpo).not.toContain(chiave);
	expect(corpo).not.toContain('Una riga di dopo la riapertura.');
	// la riga del crash non si ripete: l'errore c'è già sopra
	expect(corpo.match(/si è chiusa per un errore/g)).toBeNull();
});

test('un corpo enorme si ferma prima che l’indirizzo diventi troppo lungo', async () => {
	const enorme = { ...CRASH, messaggio: 'x'.repeat(20_000) };
	const u = new URL(indirizzoSegnala(enorme));
	expect(u.searchParams.get('body')!.length).toBeLessThanOrEqual(6002);
	expect(u.toString().length).toBeLessThan(30_000);
});

test('l’avviso alla riapertura: d’errore, resta finché non si chiude, «Segnala» apre la issue e «Vedi i dettagli» la riga', async () => {
	const { avvisi } = await import('../src/lib/avvisi.svelte');
	const { avvisaCrash } = await import('../src/lib/crash.svelte');
	avvisi.length = 0;
	await leggiCrashPrecedente(async () => CRASH);
	const aperti: string[] = [];
	const righe: (number | null)[] = [];
	avvisaCrash(CRASH, { apri: (u) => aperti.push(u), apriRegistro: (id) => righe.push(id) });
	const a = avvisi.find((x) => x.chiave === 'crash')!;
	expect(a.titolo).toBe("L'ultima volta Reasonance si è chiusa per un errore");
	expect(a.errore).toBe(true);
	expect(a.fermo).toBeFalsy();
	expect(a.dura).toBe(Infinity);
	a.azione!.fa();
	expect(aperti[0]).toMatch(/^https:\/\/github\.com\/RSNNC\/reasonance\/issues\/new\?/);
	a.seconda!.fa();
	expect(righe).toEqual([crash.idRiga]);
});
