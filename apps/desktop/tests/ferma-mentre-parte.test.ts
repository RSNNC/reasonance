import { test, expect } from 'vitest';
import type { AgentLine, TauriBridge } from '../src/lib/transport/tauri-adapter';
import { TauriAdapter } from '../src/lib/transport/tauri-adapter';
import { AntigravityCliAdapter } from '../src/lib/transport/antigravity-adapter';

// «Ferma» premuto mentre il processo della CLI sta ancora partendo (trovato dalla suite personas il 05/11/2026). Il
// lato Rust registra il processo solo alla fine di `agent_start`: un `agent_stop` o una riga di controllo arrivati
// prima vanno a vuoto, e la risposta arrivava intera. Qui la partenza si sblocca a comando, come la vera.

function ponteLento() {
	const fatto = { stops: [] as string[], interrupts: [] as string[], partiti: 0 };
	let sblocca!: () => void;
	const partito = new Promise<void>((r) => (sblocca = r));
	let righe: ((l: AgentLine) => void) | undefined;
	const bridge: TauriBridge = {
		start: async (_args, cb) => {
			righe = cb;
			await partito;
			fatto.partiti += 1;
		},
		send: async () => {},
		setModel: async () => true,
		setEffort: async () => true,
		interrupt: async (sid) => {
			fatto.interrupts.push(sid);
		},
		stop: async (sid) => {
			fatto.stops.push(sid);
		}
	};
	return { bridge, fatto, sblocca, riga: (l: AgentLine) => righe?.(l) };
}

test('Antigravity: «Ferma» durante la partenza di una ripresa → dopo la partenza il processo si ferma davvero', async () => {
	const { bridge, fatto, sblocca } = ponteLento();
	const adapter = new AntigravityCliAdapter({ bridge });
	const invio = adapter.send({ prompt: 'ancora', sessionId: 'conv-1' });
	await adapter.interrupt('conv-1');
	expect(fatto.stops).toEqual(['conv-1']); // il primo arresto: il processo forse non c'è ancora
	sblocca();
	await Promise.race([invio, new Promise((r) => setTimeout(r, 50))]);
	expect(fatto.partiti).toBe(1);
	expect(fatto.stops).toEqual(['conv-1', 'conv-1']); // ripetuto a processo partito
});

test('Antigravity: senza «Ferma» nessun arresto in più', async () => {
	const { bridge, fatto, sblocca } = ponteLento();
	const adapter = new AntigravityCliAdapter({ bridge });
	void adapter.send({ prompt: 'ancora', sessionId: 'conv-1' });
	sblocca();
	await new Promise((r) => setTimeout(r, 20));
	expect(fatto.stops).toEqual([]);
});

test('Claude (riga di controllo): «Ferma» durante la partenza → la riga si ripete a processo partito', async () => {
	const { bridge, fatto, sblocca } = ponteLento();
	const adapter = new TauriAdapter({ bridge, cli: 'claude', displayName: 'Claude' });
	const invio = adapter.send({ prompt: 'ciao', sessionId: 'sess-1' });
	await adapter.interrupt('sess-1');
	expect(fatto.interrupts).toEqual(['sess-1']);
	sblocca();
	await invio;
	expect(fatto.interrupts).toEqual(['sess-1', 'sess-1']);
	expect(fatto.stops).toEqual([]); // il processo resta vivo: si ferma il turno, non la sessione
});

test('Qwen (kill): «Ferma» durante la partenza → l’arresto si ripete a processo partito', async () => {
	const { bridge, fatto, sblocca } = ponteLento();
	const adapter = new TauriAdapter({
		bridge,
		cli: 'qwen',
		displayName: 'Qwen Code',
		interruptStyle: 'kill'
	});
	const invio = adapter.send({ prompt: 'ciao', sessionId: 'q-1' });
	await adapter.interrupt('q-1');
	sblocca();
	await invio;
	expect(fatto.stops).toEqual(['q-1', 'q-1']);
});
