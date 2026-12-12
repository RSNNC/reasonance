import { test, expect } from 'vitest';
import { CodexCliParser, type AgentEvent } from '../src/index';

// Questi NON sono eventi inventati: sono l'output VERO di `codex exec --json`, catturato dal vivo su
// codex-cli 0.144.3 con un account ChatGPT autenticato, invocato con gli stessi identici argomenti che
// usa l'app (`build_codex_args` in agent.rs):
//
//   codex exec --json --skip-git-repo-check -c sandbox_mode="danger-full-access"
//
// Il prompt: «Crea un file saluto.txt che contiene la parola CIAO, poi elencami i file con ls».
// Codex ha davvero creato il file ed eseguito il comando.
//
// Perché serve un test così: i parser scritti contro un mock passano i test e falliscono sul campo. Qui
// il contratto è inchiodato alla realtà — se una versione futura della CLI cambia il formato, questo
// test cade e ce ne accorgiamo noi, non l'utente.

const SESSIONE_REALE = [
	'{"type":"thread.started","thread_id":"019f5cf6-c722-74f2-b8a2-cd2d34e6a33e"}',
	'{"type":"turn.started"}',
	'{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"Creo il file richiesto e subito dopo verifico il contenuto della cartella con `ls`."}}',
	'{"type":"item.started","item":{"id":"item_1","type":"file_change","changes":[{"path":"/tmp/prova/saluto.txt","kind":"add"}],"status":"in_progress"}}',
	'{"type":"item.completed","item":{"id":"item_1","type":"file_change","changes":[{"path":"/tmp/prova/saluto.txt","kind":"add"}],"status":"completed"}}',
	'{"type":"item.started","item":{"id":"item_2","type":"command_execution","command":"/bin/bash -lc ls","aggregated_output":"","exit_code":null,"status":"in_progress"}}',
	'{"type":"item.completed","item":{"id":"item_2","type":"command_execution","command":"/bin/bash -lc ls","aggregated_output":"saluto.txt\\n","exit_code":0,"status":"completed"}}',
	'{"type":"item.completed","item":{"id":"item_3","type":"agent_message","text":"Creato `saluto.txt` con contenuto `CIAO`."}}',
	'{"type":"turn.completed","usage":{"input_tokens":24597,"cached_input_tokens":22016,"output_tokens":193,"reasoning_output_tokens":0}}'
];

function esegui(righe: string[]): AgentEvent[] {
	const p = new CodexCliParser('provvisorio', 't1');
	return righe.flatMap((r) => p.push(r));
}

test('sessione REALE di codex: il thread id, il testo, il file scritto e il comando eseguito arrivano tutti', () => {
	const ev = esegui(SESSIONE_REALE);
	const tipi = ev.map((e) => e.type);

	// L'id della sessione lo ASSEGNA codex (`thread.started`), e il parser non lo annuncia con un
	// evento: lo cattura e lo attacca a tutti gli eventi successivi. È quello che serve alla ripresa
	// (`codex exec resume <thread_id>`), quindi il contratto da inchiodare è che l'id VERO sostituisca
	// quello provvisorio — se restasse «provvisorio», riprendere la chat dopo un riavvio fallirebbe.
	const idVeri = new Set(ev.map((e) => e.sessionId));
	expect(idVeri, "il thread id assegnato da codex non e' stato catturato").toContain(
		'019f5cf6-c722-74f2-b8a2-cd2d34e6a33e'
	);
	expect(idVeri, "gli eventi portano ancora l'id provvisorio: la ripresa fallirebbe").not.toContain(
		'provvisorio'
	);

	// Il testo della risposta arriva all'utente.
	const testo = ev
		.filter((e) => e.type === 'text')
		.map((e) => (e as Extract<AgentEvent, { type: 'text' }>).text)
		.join('');
	expect(testo).toContain('saluto.txt');

	// Le AZIONI compaiono nel pannello Attività: il file scritto e il comando eseguito.
	const azioni = ev.filter((e) => e.type === 'tool_use') as Extract<
		AgentEvent,
		{ type: 'tool_use' }
	>[];
	const nomi = azioni.map((a) => a.toolName);
	expect(nomi, 'la scrittura del file non compare fra le azioni').toContain('file_change');
	expect(nomi, "l'esecuzione del comando non compare fra le azioni").toContain('command_execution');

	// E la sessione si chiude: senza il "fine", la chat resterebbe a girare per sempre.
	expect(tipi).toContain('done');
});

test('sessione REALE: il comando eseguito porta con sé il comando vero, non un oggetto opaco', () => {
	const ev = esegui(SESSIONE_REALE);
	const cmd = ev.find(
		(e) => e.type === 'tool_use' && e.toolName === 'command_execution'
	) as Extract<AgentEvent, { type: 'tool_use' }>;
	// L'utente deve poter LEGGERE cosa è stato eseguito, non «azione».
	expect(JSON.stringify(cmd.input)).toContain('ls');
});
