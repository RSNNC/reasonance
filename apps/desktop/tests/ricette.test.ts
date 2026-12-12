import { test, expect } from 'vitest';
import { validateTransportRecipe, RESERVED_CLI_IDS } from '@reasonance/addon-contract';
import { RICETTE, ricetta } from '../src/lib/transport/recipes';
import { TUTTE_LE_CLI } from '../src/lib/transport/cli';

// #296 F1 — le sei ricette built-in passano dallo STESSO cancello di un add-on esterno: se una non è valida per il
// contratto, non lo sarebbe nemmeno traslocata nella sua repo (F3).

test('le sei ricette sono valide per il contratto, come add-on first-party', () => {
	for (const r of RICETTE) {
		expect(
			() => validateTransportRecipe(r, { slug: 'rsnnc', trust: 'first-party' }),
			r.cliId
		).not.toThrow();
	}
});

test('una ricetta per ogni CLI, nell’ordine storico, e nessuna in più', () => {
	expect(RICETTE.map((r) => r.cliId)).toEqual([...TUTTE_LE_CLI]);
	expect([...RICETTE.map((r) => r.cliId)].sort()).toEqual([...RESERVED_CLI_IDS].sort());
	for (const cli of TUTTE_LE_CLI) expect(ricetta(cli).cliId).toBe(cli);
});

test('ogni ricetta ha il suo trasporto, Qoder compreso (#298: era nel menu ma non qui)', async () => {
	const { trasportiDalleRicette } = await import('../src/lib/transport/adapter');
	const { TauriAdapter } = await import('../src/lib/transport/tauri-adapter');
	const t = trasportiDalleRicette();
	expect(t.subscription).toBeInstanceOf(TauriAdapter);
	for (const cli of TUTTE_LE_CLI.filter((c) => c !== 'claude'))
		expect(t.clis?.[cli], cli).toBeDefined();
	expect(t.clis?.qoder).toBeInstanceOf(TauriAdapter);
	expect(Object.keys(t.clis ?? {}).sort()).toEqual(
		TUTTE_LE_CLI.filter((c) => c !== 'claude').sort()
	);
});

test('#298 ogni voce che il menu offre arriva a un trasporto: «Trasporto CLI non disponibile» non può più uscire', async () => {
	// La catena della issue, per intero: la CLI rilevata mette le sue voci nel menu → la scelta diventa un instradamento
	// (`instradamento`) → `SwitchingAdapter.pick` cerca `clis[cli]`. Prima la tabella era scritta a mano e Qoder c'era
	// nel menu ma non lì; ora menu e tabella leggono le stesse ricette, e questa prova lo tiene vero per ogni CLI.
	const { buildModelOptions, instradamento } = await import('../src/lib/chat/modelSelection');
	const { trasportiDalleRicette } = await import('../src/lib/transport/adapter');
	const { SwitchingAdapter } = await import('../src/lib/transport/switching-adapter');
	const { ALTRE_CLI } = await import('../src/lib/transport/cli');
	const clis = Object.fromEntries(ALTRE_CLI.map((c) => [c, true as const]));
	const voci = buildModelOptions({ subscription: true, enabledModels: {}, modelInfo: {}, clis });
	// il menu offre davvero tutte le altre CLI (altrimenti la prova non guarda nessuno)
	const offerte = new Set(
		voci.flatMap((v) => (v.selection.channel === 'cli' ? [v.selection.cli] : []))
	);
	expect([...offerte].sort()).toEqual([...ALTRE_CLI].sort());
	expect(offerte.has('qoder')).toBe(true);

	const tabella = trasportiDalleRicette();
	const adapter = new SwitchingAdapter(tabella);
	const scegli = (adapter as unknown as { pick(o: object): unknown }).pick.bind(adapter);
	for (const v of voci) {
		const r = instradamento(v.selection);
		expect(() => scegli({ prompt: 'ciao', ...r }), v.id).not.toThrow();
	}
});
