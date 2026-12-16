import { test, expect } from 'vitest';
import type { ImageAttachment } from '@reasonance/transport-contract';
import type { TauriBridge } from '../src/lib/transport/tauri-adapter';
import { AntigravityCliAdapter } from '../src/lib/transport/antigravity-adapter';
import { CodexCliAdapter } from '../src/lib/transport/codex-adapter';
import { OpencodeCliAdapter } from '../src/lib/transport/opencode-adapter';

// Trovato nella prova vera di Antigravity col suo account (05/11/2026, #359): l'immagine allegata era nella chat, ma
// non arrivava al lato Rust. L'adattatore delle CLI che assegnano l'id (Antigravity, Codex, opencode) mandava testo,
// modello e cartella, e le immagini no. È la causa di #304 (Codex «Non vedo alcuna immagine»).

const IMMAGINE: ImageAttachment = { mediaType: 'image/jpeg', data: '/9j/4AAQSkZJRg==' };

function ponte() {
	const partenze: Record<string, unknown>[] = [];
	const bridge: TauriBridge = {
		start: async (args) => {
			partenze.push(args as unknown as Record<string, unknown>);
		},
		send: async () => {},
		setModel: async () => true,
		setEffort: async () => true,
		interrupt: async () => {},
		stop: async () => {}
	};
	return { bridge, partenze };
}

for (const [nome, Adattatore] of [
	['Antigravity', AntigravityCliAdapter],
	['Codex', CodexCliAdapter],
	['opencode', OpencodeCliAdapter]
] as const) {
	test(`${nome}: l'immagine allegata arriva al lato Rust col turno`, async () => {
		const { bridge, partenze } = ponte();
		const adapter = new Adattatore({ bridge, newSessionId: () => 'k' });
		void adapter.send({ prompt: 'Che cosa vedi?', images: [IMMAGINE], cwd: '/progetto' });
		await new Promise((r) => setTimeout(r, 0));
		expect(partenze[0]).toMatchObject({
			prompt: 'Che cosa vedi?',
			images: [IMMAGINE],
			cwd: '/progetto'
		});
	});
}

test('senza immagini nessun campo vuoto in più', async () => {
	const { bridge, partenze } = ponte();
	const adapter = new AntigravityCliAdapter({ bridge, newSessionId: () => 'k' });
	void adapter.send({ prompt: 'ciao' });
	await new Promise((r) => setTimeout(r, 0));
	expect(partenze[0]).not.toHaveProperty('images');
});
