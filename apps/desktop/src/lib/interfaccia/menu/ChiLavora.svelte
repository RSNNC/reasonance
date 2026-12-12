<!--
	«Chi lavora con te» (design system, #menu-ai): sale dall'AI nella frase della testata. Le AI del computer sopra,
	quelle con una chiave sotto; ognuna con il suo stato in parole. L'AI di adesso porta i suoi modelli come scelte con la
	spunta. In una chat già cominciata (#350) le altre AI dicono che cosa succede: «apre una chat nuova»; un'AI da
	collegare offre «Collega», una da aggiornare «Come si aggiorna». In fondo lo spazio della chat e «Collega un'altra
	AI». Un'AI con più account (#373, C28) ha una riga per account, come ogni AI ha la sua: l'account della chat è il primo e
	porta i modelli (P19: come nel disegno, non a metà elenco), gli altri dicono «apre una chat nuova» a chat cominciata, o
	«Collega» se manca l'accesso.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import Menu from '../../aspetto/Menu.svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { stretta } from '../../aspetto/radice';
	import type { ModelOption } from '../../chat/modelSelection';
	import {
		accountDellaFamiglia,
		cliDellaFamiglia,
		famiglie,
		nomeModello,
		righeFerme,
		type FamigliaAi
	} from '../../transport/ai';
	import type { CliId } from '../../transport/cli';
	import { m } from '../../paraglide/messages.js';

	let {
		aperto = $bindable(false),
		ancora,
		opzioni,
		scelto,
		aiDellaChat,
		spazio = '',
		inUso = '',
		onScegli,
		onCollega,
		onDaCollegare,
		onDaAggiornare
	}: {
		aperto?: boolean;
		ancora?: HTMLElement | undefined;
		opzioni: readonly ModelOption[];
		scelto: string;
		/** La chiave dell'AI di una chat già cominciata (`sub`, `cli:codex`); assente = si sceglie qualunque AI. */
		aiDellaChat?: string | undefined;
		/** Lo spazio della chat in parole («C'è ancora molto spazio in questa chat.»), quando si sa. */
		spazio?: string;
		/** Con «Automatico»: il modello che risponde davvero («Opus 5.5»), appena la CLI lo dice (#202). */
		inUso?: string;
		onScegli: (id: string) => void;
		/** «Collega un'altra AI»: le Impostazioni delle AI. */
		onCollega: () => void;
		/** Un'AI (o un suo account, #373) da collegare toccata nel menu: `account` è l'account aggiunto, assente per quello di sempre. */
		onDaCollegare?: ((cli: CliId, account?: string) => void) | undefined;
		onDaAggiornare?: ((cli: CliId) => void) | undefined;
	} = $props();

	const ora = $derived(famiglie(opzioni));
	/**
	 * Le righe non si muovono sotto la mano (`righeFerme`): quelle di quando il menu si è aperto restano com'erano finché è
	 * aperto, e le AI che finiscono il controllo adesso si aggiungono in fondo (sul foglio del telefono, che cresce verso
	 * l'alto, aspettano la prossima apertura). La foto si prende prima del disegno e si toglie alla chiusura.
	 */
	let viste = $state.raw<FamigliaAi[] | null>(null);
	$effect.pre(() => {
		const sta = aperto;
		untrack(() => {
			viste = sta ? (viste ?? ora) : null;
		});
	});
	const tutte = $derived(viste ? righeFerme(viste, ora, !stretta()) : ora);
	/**
	 * L'account della chat va in cima alle righe della sua AI (il disegno, `disegnaMenu` di `account.js`: il blocco con i modelli
	 * sta dove sta l'AI, e gli altri account le vengono dietro). Le altre AI restano dove sono.
	 */
	function accountDellaChatPerPrimo(voci: FamigliaAi[]): FamigliaAi[] {
		const i = voci.findIndex((f) => f.opzioni.some((o) => o.id === scelto));
		const att = voci[i];
		if (!att || !att.account) return voci;
		const cli = cliDellaFamiglia(att.chiave);
		const primo = voci.findIndex((f) => cliDellaFamiglia(f.chiave) === cli);
		if (primo < 0 || primo === i) return voci;
		const fuori = [...voci];
		fuori.splice(i, 1);
		fuori.splice(primo, 0, att);
		return fuori;
	}
	const gruppi = $derived(
		[
			{
				nome: m.menu_chi_sul_computer(),
				voci: accountDellaChatPerPrimo(tutte.filter((x) => x.gruppo === 'computer'))
			},
			{ nome: m.menu_chi_con_una_chiave(), voci: tutte.filter((x) => x.gruppo === 'chiave') }
		].filter((g) => g.voci.length)
	);

	function chiudi(): void {
		aperto = false;
		ancora?.focus({ preventScroll: true });
	}
	function scegli(id: string): void {
		onScegli(id);
		chiudi();
	}
	function stato(f: FamigliaAi, dentro = false): string {
		if (f.daAggiornare) return m.menu_chi_da_aggiornare();
		// con più account l'account sta nella riga al posto di «come» (C28): è ciò che distingue una riga dall'altra
		if (f.daCollegare)
			return f.account
				? m.menu_chi_da_collegare_account({ account: f.account })
				: m.menu_chi_da_collegare();
		if (f.gruppo === 'chiave')
			return f.opzioni.length === 1
				? m.menu_chi_modello_uno({ n: f.opzioni.length })
				: m.menu_chi_modelli_molti({ n: f.opzioni.length });
		const come = f.account
			? m.menu_chi_pronta_account({ account: f.account })
			: f.comeTipo === 'abbonamento' || f.comeTipo === 'account'
				? m.menu_chi_pronta_tuo({ come: f.come })
				: m.menu_chi_pronta({ come: f.come });
		// il nome del modello non va a capo in mezzo («Sonnet» a una riga e «5.5» all'altra)
		return dentro && inUso
			? m.menu_chi_ora_risponde({ stato: come, modello: inUso.replace(' ', '\u00a0') })
			: come;
	}
	function tocca(f: FamigliaAi): void {
		const cli = cliDellaFamiglia(f.chiave);
		if (f.daAggiornare && cli) {
			chiudi();
			onDaAggiornare?.(cli);
			return;
		}
		// «Collega» di un account, a chat cominciata (P19, giudizio 9): la chat non si lascia per collegarlo, come nel disegno
		// (`data-collega-ai`: apre Collega e basta). Prima si apriva una chat nuova subito, con l'account di sempre nella frase
		// finché il collegamento non finiva. Collegato, la sua riga dirà «apre una chat nuova».
		if (f.daCollegare && f.account && cli && aiDellaChat) {
			chiudi();
			onDaCollegare?.(cli, accountDellaFamiglia(f.chiave) ?? undefined);
			return;
		}
		scegli(f.opzioni[0]!.id);
		if (f.daCollegare && cli) onDaCollegare?.(cli, accountDellaFamiglia(f.chiave) ?? undefined);
	}
</script>

<Menu bind:aperto {ancora} etichetta={m.menu_chi_titolo()} ruolo="dialog" id="menu-ai">
	<p class="menu__titolo">{m.menu_chi_titolo()}</p>
	{#each gruppi as g (g.nome)}
		<p class="menu__gruppo">{g.nome}</p>
		{#each g.voci as f (f.chiave)}
			{@const dentro = f.opzioni.some((o) => o.id === scelto)}
			{@const altrove = !!aiDellaChat && f.chiave !== aiDellaChat}
			{#if dentro && !f.daAggiornare}
				<div class="menu__voce menu__voce--ai">
					<span><b>{f.nome}</b><span class="menu__stato">{stato(f, true)}</span></span>
					{#if f.opzioni.length > 1}
						<div
							class="menu__modelli"
							role="radiogroup"
							aria-label={m.menu_chi_modelli_di({ nome: f.nome })}
						>
							{#each f.opzioni as o (o.id)}
								<button
									type="button"
									role="radio"
									aria-checked={o.id === scelto}
									class="menu__modello"
									onclick={() => scegli(o.id)}>{nomeModello(o)}<Icona nome="spunta" /></button
								>
							{/each}
						</div>
					{/if}
				</div>
			{:else}
				<button type="button" class="menu__voce" onclick={() => tocca(f)}
					><span><b>{f.nome}</b><span class="menu__stato">{stato(f)}</span></span
					>{#if f.daAggiornare}<span class="menu__nota">{m.menu_chi_come_si_aggiorna()}</span
						>{:else if f.daCollegare}<span class="menu__nota">{m.menu_chi_collega()}</span
						>{:else if altrove}<span class="menu__nota">{m.menu_chi_apre_una_chat_nuova()}</span
						>{/if}</button
				>
			{/if}
		{/each}
	{:else}
		<p class="menu__frase">{m.menu_chi_nessuna()}</p>
	{/each}
	{#if spazio}<p class="menu__spazio">{spazio}</p>{/if}
	<button
		type="button"
		class="menu__piede"
		onclick={() => {
			aperto = false;
			onCollega();
		}}><Icona nome="piu" />{m.menu_chi_collega_un_altra()}</button
	>
</Menu>
