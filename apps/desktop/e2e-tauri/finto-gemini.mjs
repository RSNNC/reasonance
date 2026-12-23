// Finto server Gemini per provare Antigravity (`agy`) SENZA account (#359, verificato il 05/11/2026 su agy 1.5.0).
//
// `agy` accetta una chiave Gemini e un indirizzo a scelta: in una casa di prova si scrive
// `~/.gemini/antigravity-cli/settings.json` = {"modelProvider":"gemini"} e si lancia con
// `GEMINI_API_KEY=finta GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:18766`. Risponde a `streamGenerateContent?alt=sse`
// come un modello vero: testo a pezzi lenti, un pensiero, `run_command` (ls -1) e `write_file` (nuovo.txt in
// CARTELLA), poi la risposta finale. `agy` esegue gli strumenti davvero. Il login vero di `agy` non si tocca.
//
//   CARTELLA=/percorso/del/progetto node apps/desktop/e2e-tauri/finto-gemini.mjs   (CARTELLA facoltativa)
// Con FINTO_CORPI=<cartella> registra anche i corpi interi delle richieste (#261).
import http from 'node:http';
import { vitaDelFinto } from './finto-vita.mjs';
import fs from 'node:fs';
const LOG = process.env.FINTO_LOG || '/dev/null';
const CART = process.env.CARTELLA;
/** Se c'è, ogni corpo ricevuto finisce intero in `$FINTO_CORPI/<n>-gemini.json` (#261). */
const CORPI = process.env.FINTO_CORPI;
if (CORPI) fs.mkdirSync(CORPI, { recursive: true });
let corpi = 0;
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const usage = {
	promptTokenCount: 1200,
	candidatesTokenCount: 20,
	thoughtsTokenCount: 7,
	totalTokenCount: 1227
};
const parte = (p, fine) => ({
	candidates: [
		{ content: { role: 'model', parts: [p] }, ...(fine ? { finishReason: 'STOP' } : {}) }
	],
	...(fine ? { usageMetadata: usage } : {})
});
/** La cartella di lavoro che agy scrive nel suo prompt di sistema («Command Working Directory: …»). */
function cartellaDiLavoro(j) {
	const testo = (j.systemInstruction?.parts ?? []).map((p) => p.text ?? '').join('\n');
	return /Command Working Directory: (\S+)/.exec(testo)?.[1];
}
async function sse(res, chunks) {
	res.writeHead(200, { 'content-type': 'text/event-stream' });
	for (const c of chunks) {
		res.write(`data: ${JSON.stringify(c)}\r\n\r\n`);
		await pausa(700);
	}
	res.end();
}
const server = http.createServer((req, res) => {
	let b = '';
	req.on('data', (c) => (b += c));
	req.on('end', async () => {
		let j = {};
		try {
			j = JSON.parse(b);
		} catch {}
		const contents = j.contents ?? [];
		const risultati = contents
			.flatMap((c) => c.parts ?? [])
			.filter((p) => p.functionResponse).length;
		fs.appendFileSync(
			LOG,
			`${new Date().toISOString()} ${req.url.split('?')[0]} contents=${contents.length} risultati=${risultati}\n`
		);
		// i corpi interi, per vedere che cosa arriva al modello (le istruzioni di Reasonance, #261)
		if (CORPI) {
			corpi += 1;
			fs.writeFileSync(`${CORPI}/${String(corpi).padStart(3, '0')}-gemini.json`, b || '{}');
		}
		if (/flash-lite/.test(req.url)) return sse(res, [parte({ text: 'Saluto' }, true)]);
		// La frase-spia PROVA-LENTO <secondi> (#442): la domanda della persona (agy la mette in <USER_REQUEST>, e dopo aggiunge
		// un suo messaggio di sistema) aspetta tanti secondi prima della risposta, ma solo se il modello non ha ancora risposto
		// dopo di lei: per premere «Ferma» prima che agy scriva il suo primo evento
		const richiesta = contents.findLastIndex((c) => JSON.stringify(c).includes('<USER_REQUEST>'));
		const lento = Number(
			/PROVA-LENTO (\d{1,3})/.exec(JSON.stringify(contents[richiesta] ?? ''))?.[1] ?? 0
		);
		if (lento && contents.findLastIndex((c) => c.role === 'model') < richiesta)
			await pausa(lento * 1000);
		// La frase-spia PROVA-STRUMENTO (#262): lo strumento dell'anteprima, con il `call_mcp_tool` di agy (che
		// presenta il server del nostro plugin come `reasonance_reasonance-browser`), poi la risposta.
		if (contents.some((c) => JSON.stringify(c).includes('PROVA-STRUMENTO'))) {
			if (risultati === 0)
				return sse(res, [
					parte(
						{
							functionCall: {
								name: 'call_mcp_tool',
								args: {
									ServerName: 'reasonance_reasonance-browser',
									ToolName: 'browser_snapshot',
									Arguments: {}
								}
							}
						},
						true
					)
				]);
			return sse(res, [parte({ text: 'The preview tool answered.' }, true)]);
		}
		if (risultati === 0)
			return sse(res, [
				parte({ text: 'I should list the folder first.', thought: true }),
				parte({ text: 'Let me ' }),
				parte({ text: 'look at ' }),
				parte({ text: 'the folder.' }),
				parte(
					{
						functionCall: {
							name: 'run_command',
							args: { CommandLine: 'ls -1', toolSummary: 'List files', WaitMsBeforeAsync: 5000 }
						}
					},
					true
				)
			]);
		if (risultati === 1)
			return sse(res, [
				parte(
					{
						functionCall: {
							name: 'write_file',
							// il percorso intero (agy rifiuta i relativi, e il file non nascerebbe): la cartella è CARTELLA, o
							// quella di lavoro che agy dichiara nel suo prompt (l'app vera sceglie lei la cartella del progetto)
							args: {
								Path: `${CART ?? cartellaDiLavoro(j) ?? '.'}/nuovo.txt`,
								Content: 'hello\n',
								Overwrite: true
							}
						}
					},
					true
				)
			]);
		return sse(res, [
			parte({ text: 'Hi! ' }),
			parte({ text: 'I listed the folder ' }),
			parte({ text: 'and wrote nuovo.txt.' }),
			parte({ text: '' }, true)
		]);
	});
});
vitaDelFinto(server, 'finto gemini', 18766);
server.listen(18766, '127.0.0.1', () => console.log('finto gemini su 18766'));
