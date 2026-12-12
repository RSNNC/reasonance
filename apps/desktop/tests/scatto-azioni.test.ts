import { test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { MockAdapter } from '@reasonance/transport-contract';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';

/**
 * Non è un test: è il banco per GUARDARE «Che cosa ha fatto» (#273) nel suo caso vero — più azioni di fila, con i
 * file toccati e le righe aggiunte. Il MockAdapter del server di sviluppo ne emette una sola, quindi il caso principale
 * non si vedrebbe da nessuna parte. Due foto: chiuso (come resta a lavoro finito) e aperto.
 *
 * Gli scatti finiscono dove Playwright mette gli altri: `screenshot-app-test/`.
 */
test('scatto: il racconto del lavoro con molte azioni', async () => {
	const messages = [
		{
			id: 'u1',
			role: 'user' as const,
			blocks: [
				{
					kind: 'text' as const,
					id: 'ub1',
					role: 'user' as const,
					sentences: ['Sistema il progetto'],
					draft: ''
				}
			]
		},
		{
			id: 'a1',
			role: 'assistant' as const,
			blocks: [
				{
					kind: 'text' as const,
					id: 'ab1',
					role: 'assistant' as const,
					sentences: ['Certo. Guardo i file e sistemo.'],
					draft: ''
				},
				{
					kind: 'tool_use' as const,
					id: 't1',
					toolName: 'Read',
					input: { file_path: '/p/vite.config.ts' }
				},
				{ kind: 'tool_result' as const, id: 'r1', output: 'ok', isError: false },
				{
					kind: 'tool_use' as const,
					id: 't2',
					toolName: 'Grep',
					input: { pattern: 'export default' }
				},
				{ kind: 'tool_result' as const, id: 'r2', output: 'ok', isError: false },
				{
					kind: 'tool_use' as const,
					id: 't3',
					toolName: 'Edit',
					input: { file_path: '/p/vite.config.ts', old_string: 'a', new_string: 'a\nb\nc' }
				},
				{ kind: 'tool_result' as const, id: 'r3', output: 'ok', isError: false },
				{ kind: 'tool_use' as const, id: 't4', toolName: 'Bash', input: { command: 'pnpm build' } },
				{ kind: 'tool_result' as const, id: 'r4', output: 'ok', isError: false },
				{
					kind: 'tool_use' as const,
					id: 't5',
					toolName: 'Write',
					input: { file_path: '/p/README.md', content: '# Progetto\n\nCome si avvia.\n' }
				},
				{ kind: 'tool_result' as const, id: 'r5', output: 'ok', isError: false },
				{
					kind: 'text' as const,
					id: 'ab2',
					role: 'assistant' as const,
					sentences: ['Fatto: la build passa e ho aggiornato il README.'],
					draft: ''
				}
			]
		}
	];
	await page.viewport(1280, 800);
	const screen = await render(Conversazione, {
		adapter: new MockAdapter(),
		initialMessages: messages,
		projectDir: '/p/negozio-bici'
	});
	await page.screenshot({ path: '../../../screenshot-app-test/273-molte-azioni.png' });
	await screen.getByRole('button', { name: 'Che cosa ha fatto' }).click();
	await new Promise((r) => setTimeout(r, 400)); // l'apertura dura --t-medio
	await page.screenshot({ path: '../../../screenshot-app-test/273-molte-azioni-aperto.png' });
});
