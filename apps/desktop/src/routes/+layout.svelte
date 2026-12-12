<script lang="ts">
	// il design system (copia di sola lettura, src/lib/aspetto/ORIGINE.json)
	import '../lib/aspetto/aspetto.css';
	import type { Snippet } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';
	import { initPreferenze } from '../lib/aspetto/preferenze';
	import { getLocale, getTextDirection } from '#lib/paraglide/runtime.js';
	import { initEarcons } from '#lib/earcons.js';
	import { applicaGrafica } from '#lib/shell/grafica.js';
	import { inTauri } from '#lib/transport/cli.js';

	let { children }: { children: Snippet } = $props();

	// Predisposizione multilingua (NFR6): allinea `<html lang>` e `dir` alla lingua attiva.
	// Un cambio lingua ricarica l'app (strategia Paraglide), perciò basta impostarli all'avvio;
	// `getTextDirection()` restituisce già 'ltr'/'rtl' → pronto per lingue RTL future.
	$effect(() => {
		document.documentElement.lang = getLocale();
		document.documentElement.dir = getTextDirection();
		// Le scelte d'aspetto salvate: app.html le scrive già prima del primo disegno; questa è la rete di sicurezza.
		initPreferenze();
		// Sblocco audio al primo gesto (WebKitGTK sospende l'AudioContext senza gesto):
		// senza questo gli earcon di stato restano MUTI (collaudo utente).
		initEarcons();
		// La grafica semplice (senza sfocatura) quando l'accelerazione è spenta.
		void applicaGrafica();
		// Il lato Rust dice nella lingua scelta gli errori, i titoli delle finestre e i testi letti (src-tauri/parole/).
		// Fuori da Tauri non c'è un lato Rust; un binario più vecchio senza il comando non rompe l'avvio.
		if (inTauri()) void invoke('parole_imposta_lingua', { lingua: getLocale() }).catch(() => {});
	});
</script>

{@render children()}
