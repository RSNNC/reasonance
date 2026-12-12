<script lang="ts">
	import Impostazioni from '#lib/interfaccia/Impostazioni.svelte';
	// Banco di prova della finestra «Collega» (#200), nel browser: un motore FINTO recita la CLI, così si vedono e si
	// provano tutti gli stati senza toccare gli account veri. Il link è d'esempio.
	// ?cli=claude|codex|qwen|antigravity|opencode|qoder  ?esito=ok|errore|nonpronta  ?terminale=si|no  ?tema=notte|carta
	// ?esito=annullato|occupata (Codex): il primo tentativo cade come cade `codex login` quando un altro accesso a Codex parte sullo
	// stesso computer (con le righe vere, `righe-vere.ts`); al secondo («Riprova», chiuso l'altro) il login va a buon fine
	import Comando from '#lib/aspetto/Comando.svelte';
	import Collega from '#lib/interfaccia/primo/Collega.svelte';
	import { TUTTE_LE_CLI, type CliId } from '#lib/transport/cli.js';
	import type { EventoLogin, MotoreLogin } from '#lib/transport/login.js';
	import { ricetta } from '#lib/transport/recipes/index.js';
	import {
		CODEX_LOGIN_ANNULLATO_FINE,
		CODEX_LOGIN_ANNULLATO_PRIMA,
		CODEX_LOGIN_PORTA_OCCUPATA
	} from './righe-vere';

	const q = new URLSearchParams(location.search);
	const esito = q.get('esito') ?? 'ok';
	const conTerminale = q.get('terminale') !== 'no';
	const ritmo = Number(q.get('ritmo') ?? '1'); // 0 = tutto subito (le prove), 1 = come una CLI vera
	const tema = q.get('tema');
	if (tema) document.documentElement.dataset.tema = tema === 'carta' ? 'giorno' : 'notte';

	let cli: CliId | null = $state((q.get('cli') as CliId | null) ?? null);
	let registro: string[] = $state([]);
	const annota = (r: string) => (registro = [...registro, r]);
	const dopo = (ms: number) => new Promise((ok) => setTimeout(ok, ms * ritmo));

	let suEvento: ((e: EventoLogin) => void) | null = null;
	let tentativi = 0;
	/** Questo tentativo è quello che cade (solo il primo) per «annullato» o «occupata». */
	const cade = (cosa: 'annullato' | 'occupata') => esito === cosa && tentativi === 1;
	let controlli = 0;
	let nelTerminale = false; // nel terminale l'accesso arriva al terzo controllo; negli altri modi subito

	const motore: MotoreLogin = {
		async avvia(c, metodo, ev) {
			annota(`avvia ${c} ${metodo}`);
			suEvento = ev;
			tentativi++;
			const m = ricetta(c).login?.methods.find((x) => x.id === metodo);
			void (async () => {
				await dopo(600);
				if (cade('occupata')) {
					// la CLI non parte: una riga sola, nessun link, uscita 1
					ev({ kind: 'line', text: CODEX_LOGIN_PORTA_OCCUPATA });
					ev({ kind: 'exit', code: 1 });
					return;
				}
				if (cade('annullato'))
					for (const text of CODEX_LOGIN_ANNULLATO_PRIMA) ev({ kind: 'line', text });
				ev({ kind: 'link', url: `https://accesso.example/${c}?state=prova` });
				if (m?.kind === 'link-code') {
					await dopo(100);
					ev({ kind: 'codeRequested' });
				}
			})();
			return 'prova-1';
		},
		async rispondi(id, testo) {
			annota(`rispondi ${testo}`);
			await dopo(900);
			if (esito === 'errore' || testo === 'sbagliato') {
				suEvento?.({
					kind: 'line',
					text: 'OAuth error: Invalid code. Please make sure the full code was copied'
				});
				suEvento?.({ kind: 'exit', code: 1 });
			} else suEvento?.({ kind: 'exit', code: 0 });
		},
		async annulla(id) {
			annota(`annulla ${id}`);
		},
		async chiave(c, metodo, k, scelta) {
			annota(`chiave ${c} ${metodo} ${'•'.repeat(Math.min(k.length, 8))} ${scelta ?? ''}`);
			await dopo(800);
			if (esito === 'errore' || k === 'sbagliata')
				throw 'Incorrect API key provided: sk-pro****ova. You can find your API key at https://platform.openai.com/account/api-keys.';
		},
		async terminale(c, metodo) {
			annota(`terminale ${c} ${metodo}`);
			await dopo(300);
			nelTerminale = true;
			controlli = 0;
			if (!conTerminale) throw 'nessun terminale';
		},
		async accesso(c) {
			controlli++;
			annota(`accesso ${c} (${controlli})`);
			await dopo(500);
			if (esito === 'nonpronta')
				return { ready: false, detail: 'Not logged in. Run `claude auth login`.' };
			return { ready: !nelTerminale || controlli >= 3, detail: 'not authenticated yet' };
		},
		async apriLink(url) {
			annota(`apri ${url}`);
			if (q.get('browser') === 'no') throw 'nessun browser';
			const m = cli ? ricetta(cli).login?.methods : undefined;
			// link-wait: il browser finisce da solo dopo un po'
			if (m?.some((x) => x.kind === 'link-wait')) {
				await dopo(2500);
				if (cade('annullato')) {
					// un altro `codex login` ha preso la porta mentre la persona era nel browser: questo si annulla
					suEvento?.({ kind: 'line', text: CODEX_LOGIN_ANNULLATO_FINE });
					suEvento?.({ kind: 'exit', code: 1 });
				} else if (esito === 'errore') {
					suEvento?.({ kind: 'line', text: 'Error: login was cancelled in the browser' });
					suEvento?.({ kind: 'exit', code: 1 });
				} else suEvento?.({ kind: 'exit', code: 0 });
			}
		}
	};
</script>

<main class="banco">
	<p class="etichetta-maiuscola">Banco di prova · eventi finti, link d'esempio</p>
	<div class="file">
		{#each TUTTE_LE_CLI as c (c)}
			<Comando onclick={() => (cli = c)}>Collega {ricetta(c).displayName}</Comando>
		{/each}
	</div>
	<ol class="registro" aria-label="Che cosa ha chiesto la finestra">
		{#each registro as r, i (i)}<li>{r}</li>{/each}
	</ol>
</main>

<Collega bind:cli {motore} oncollegata={(c) => void annota(`collegata ${c}`)} />
<!-- «Vedi i dettagli» apre il registro sopra Collega (D23) -->
<Impostazioni />

<style>
	.banco {
		display: grid;
		gap: 16px;
	}
	.file {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
</style>
