<script lang="ts">
	// Banco di prova delle risposte (foto e prove, nel browser): gli stati che le risposte finte non producono — file
	// scritti e modificati, l'errore detto in parole, il permesso, il testo lungo con codice ed elenchi, il lavoro in
	// corso. ?stato=finito|errore|lavora. Il turno è quello del design system (conversazione/Turno.svelte).
	import Turno from '#lib/interfaccia/conversazione/Turno.svelte';
	import type { UiMessage } from '#lib/chat/types.js';

	const stato = new URLSearchParams(location.search).get('stato') ?? 'finito';
	const t0 = Date.now() - 11_100;
	const testo = (id: string, t: string) => ({
		kind: 'text' as const,
		id,
		role: 'assistant' as const,
		sentences: [t],
		draft: ''
	});
	const uso = (id: string, toolName: string, input: unknown, dt: number) => ({
		kind: 'tool_use' as const,
		id,
		toolName,
		input,
		toolUseId: id,
		at: t0 + dt
	});
	const fine = (id: string, dt: number, isError = false) => ({
		kind: 'tool_result' as const,
		id: id + 'r',
		output: isError ? 'connessione interrotta' : 'ok',
		isError,
		toolUseId: id,
		at: t0 + dt
	});
	const blocchi = [
		uso('a', 'Read', { file_path: '/p/negozio-bici/README.md' }, 0),
		fine('a', 800),
		uso('b', 'Write', { file_path: '/p/negozio-bici/index.html', content: 'x\n'.repeat(84) }, 900),
		fine('b', 5100),
		testo(
			't1',
			'Ho preparato la pagina della **Ciclofficina Rossi**: in alto il nome e una frase che invita a pedalare, poi le tre bici in vetrina con il prezzo.'
		),
		uso('c', 'Write', { file_path: '/p/negozio-bici/stile.css', content: 'x\n'.repeat(126) }, 5200),
		fine('c', 8300, stato === 'errore'),
		...(stato === 'errore'
			? [
					{
						kind: 'error' as const,
						id: 'e',
						message:
							'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'
					}
				]
			: [
					uso(
						'd',
						'Edit',
						{
							file_path: '/p/negozio-bici/prenota.js',
							old_string: 'a\nb',
							new_string: 'a\nb\nc\nd'
						},
						8400
					),
					fine('d', 10300),
					testo(
						't2',
						"Il pulsante «Prenota un giro» apre un modulo semplice:\n\n- nome\n- telefono\n- il sabato che preferisci\n\nPer ora le prenotazioni arrivano nella console:\n\n```js\nmodulo.addEventListener('submit', (e) => {\n  e.preventDefault();\n});\n```\n\nQuando vuoi le facciamo arrivare per [email](https://example.com)."
					),
					{
						kind: 'permission' as const,
						id: 'p',
						toolName: 'Bash',
						input: { command: 'npm install' },
						requestId: 'r'
					}
				])
	];
	const msg: UiMessage = {
		id: 'm',
		role: 'assistant',
		at: t0,
		durata: stato === 'lavora' ? undefined : 11_100,
		blocks: blocchi
	};
</script>

<main class="banco">
	<ol class="conversazione__turni" aria-label="La conversazione">
		<Turno
			domanda={{
				id: 'u',
				role: 'user',
				at: t0,
				blocks: [
					{
						kind: 'text',
						id: 'ut',
						role: 'user',
						sentences: [
							'Fammi la pagina della Ciclofficina Rossi, con le bici e un modulo per prenotare.'
						],
						draft: ''
					}
				]
			}}
			risposta={msg}
			inCorso={stato === 'lavora'}
			inizio={t0}
			nomeAi="Claude"
			modello="Opus 5.5"
			frase="Accordo le idee…"
			anteprima={stato === 'finito'}
			ultimo
			onRifai={() => {}}
			onAnteprima={() => {}}
			onFile={() => {}}
			onAttivita={() => {}}
			onTornaPrima={() => {}}
		/>
	</ol>
</main>

<style>
	.banco {
		height: 100vh;
		overflow: auto;
		display: grid;
	}
</style>
