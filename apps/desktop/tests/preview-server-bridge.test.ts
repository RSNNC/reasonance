import { test, expect, vi } from 'vitest';
import { createTauriPreviewServer } from '../src/lib/preview/preview-server';
import { previewBridgeSource } from '../src/lib/preview/edit-bridge';

/**
 * Bridge verso il server dell'Anteprima. Il contratto che conta: in BOTH i modi passiamo al Rust il
 * sorgente del bridge, perché è lui a iniettarlo nell'HTML servito — è ciò che ci ha permesso di
 * buttare la webview nativa (rotta su Linux, Tauri #10420) e tornare a un semplice `<iframe>`.
 */
function fakeInvoke() {
	const calls: { cmd: string; args: unknown }[] = [];
	const invoke = vi.fn(async (cmd: string, args?: unknown) => {
		calls.push({ cmd, args });
		if (cmd === 'preview_serve') return 'http://127.0.0.1:54321/';
		if (cmd === 'pick_project_folder') return '/home/me/sito';
		return undefined;
	}) as unknown as Parameters<typeof createTauriPreviewServer>[0];
	return { invoke, calls };
}

test('serveFolder: passa la cartella E il bridge, e ritorna l’URL del NOSTRO server', async () => {
	const { invoke, calls } = fakeInvoke();
	const s = createTauriPreviewServer(invoke);

	const url = await s.serveFolder('/home/me/sito');
	expect(url).toBe('http://127.0.0.1:54321/'); // l'iframe punta a noi, non al sito

	expect(calls[0]?.cmd).toBe('preview_serve');
	const args = calls[0]?.args as { folder?: string; upstream?: string; script?: string };
	expect(args.folder).toBe('/home/me/sito');
	expect(args.upstream).toBeUndefined();
	expect(args.script).toBe(previewBridgeSource); // il bridge lo inietta il server
});

test('serveUpstream: fa da reverse-proxy all’indirizzo, sempre col bridge', async () => {
	const { invoke, calls } = fakeInvoke();
	const s = createTauriPreviewServer(invoke);

	const url = await s.serveUpstream('http://localhost:5173');
	expect(url).toBe('http://127.0.0.1:54321/');

	const args = calls[0]?.args as { folder?: string; upstream?: string; script?: string };
	expect(args.upstream).toBe('http://localhost:5173');
	expect(args.folder).toBeUndefined();
	expect(args.script).toBe(previewBridgeSource);
});

test('il bridge iniettato NON usa più l’IPC di Tauri (solo postMessage)', () => {
	// La pagina gira in un iframe cross-origin: non deve poter parlare con l'app via IPC.
	// La capability `remote` e il comando `preview_event` sono stati rimossi.
	expect(previewBridgeSource).not.toContain('preview_event');
	expect(previewBridgeSource).not.toContain('__TAURI_INTERNALS__');
	expect(previewBridgeSource).toContain('postMessage');
});

test('dev-server: cerca per CARTELLA, non per porta (è ciò che lo lega alla chat giusta)', async () => {
	const { invoke, calls } = fakeInvoke();
	const s = createTauriPreviewServer(invoke);

	await s.findDevServer('/home/me/negozio');
	await s.suggestDevCommand('/home/me/negozio');
	await s.startDevServer('/home/me/negozio', 'pnpm dev');
	await s.stopDevServer();

	expect(calls.map((c) => c.cmd)).toEqual([
		'dev_server_find',
		'dev_server_suggest',
		'dev_server_start',
		'dev_server_stop'
	]);
	// La cartella è l'identità del progetto: senza, non sapremmo QUALE server è di QUESTA chat.
	expect((calls[0]?.args as { projectDir: string }).projectDir).toBe('/home/me/negozio');
	const start = calls[2]?.args as { projectDir: string; command: string };
	expect(start.projectDir).toBe('/home/me/negozio');
	expect(start.command).toBe('pnpm dev');
});

test('stop / detach / closeDetached invocano i comandi giusti', async () => {
	const { invoke, calls } = fakeInvoke();
	const s = createTauriPreviewServer(invoke);

	await s.stop();
	await s.detach('http://127.0.0.1:54321/');
	await s.closeDetached();
	expect(calls.map((c) => c.cmd)).toEqual([
		'preview_serve_stop',
		'preview_detach',
		'preview_close'
	]);
	expect((calls[1]?.args as { url: string }).url).toBe('http://127.0.0.1:54321/');
});
