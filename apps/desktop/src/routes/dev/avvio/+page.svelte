<script lang="ts">
	// Banco di prova del primo avvio (e2e e foto, nel browser): le sonde finte dicono che cosa c'è sul computer.
	// ?stato=loading|not-installed|not-logged-in|ready
	import PrimoAvvio from '#lib/interfaccia/primo/PrimoAvvio.svelte';
	import { startupState } from '#lib/transport/startupState.svelte.js';
	import { TUTTE_LE_CLI, type CliId, type StartupStatus } from '#lib/transport/cli.js';

	const stato = (new URLSearchParams(location.search).get('stato') ?? 'ready') as StartupStatus;
	const finta = (cli: CliId, installed: boolean, ready: boolean) =>
		startupState.setCliProbe({
			cli,
			detect: { installed, path: null, version: installed ? '1.2.3' : null },
			ready
		});
	if (stato !== 'loading') {
		finta('claude', stato !== 'not-installed', stato === 'ready');
		finta('codex', stato === 'ready', false);
		for (const c of TUTTE_LE_CLI) if (c !== 'claude' && c !== 'codex') finta(c, false, false);
	}
	let entrato = $state(false);
	// il foglio del primo avvio vuole la radice col segno del benvenuto (lo mette il cancello nell'app)
	$effect(() => {
		document.documentElement.toggleAttribute('data-benvenuto', !entrato);
	});
</script>

{#if entrato}
	<p class="entrato">Entrato nell'app.</p>
{:else}
	<PrimoAvvio
		status={stato}
		onRicontrolla={() => {}}
		onEntra={() => (entrato = true)}
		onChiave={() => (entrato = true)}
	/>
{/if}
