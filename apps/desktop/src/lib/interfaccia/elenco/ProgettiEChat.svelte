<!--
	«Progetti e chat» (design system, componenti/elenco.css): sale dal nome del progetto sopra la colonna della
	conversazione (al telefono a tutto schermo). La ricerca in alto, «Nuova chat», poi i progetti con le loro chat; la chat
	che lavora lo dice, la bozza si legge. Le azioni (Rinomina, Elimina) stanno nel menu «…» di ogni chat; eliminare chiede
	prima che cosa fare della cartella. Con l'elenco aperto la conversazione che copre non si vede e non si sente.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import Menu from '../../aspetto/Menu.svelte';
	import Conferma from '../../aspetto/Conferma.svelte';
	import { elenco as tastiElenco, fuocoCheTorna } from '../../aspetto/tastiera';
	import { entra, esce } from '../../aspetto/transizioni';
	import { annuncia } from '../../annunci.svelte';
	import { avvisa } from '../../avvisi.svelte';
	import type { Chat } from '../../chat/chatStore.svelte';
	import { raggruppa, quando, nomeCartella } from '../../shell/progetti';
	import { m } from '../../paraglide/messages.js';

	let {
		aperto = $bindable(false),
		chats = [],
		currentId = null,
		agenteLavora = false,
		nomeAi = '',
		archivioNonSalva = false,
		onNuova,
		onScegli,
		onRinomina,
		onElimina,
		onChiuso
	}: {
		aperto?: boolean;
		chats?: Chat[];
		currentId?: string | null;
		agenteLavora?: boolean;
		/** Chi lavora nella chat aperta: «Claude sta lavorando». */
		nomeAi?: string;
		/**
		 * Le chat non si salvano sul disco (#436): la riga lo dice finché un salvataggio non riesce, anche se la persona ha chiuso l'avviso con la ×
		 * (chiuso, non torna fino al prossimo avvio: qui resta detto, come nel disegno, `.elenco__archivio`).
		 */
		archivioNonSalva?: boolean;
		onNuova?: () => void;
		onScegli?: (id: string) => void;
		onRinomina?: (id: string, titolo: string) => void | Promise<void>;
		onElimina?: (id: string, ancheIFile: boolean) => void;
		/** L'elenco si è chiuso senza scegliere: il fuoco torna al nome del progetto. */
		onChiuso?: () => void;
	} = $props();

	let cerca = $state('');
	let campoCerca = $state<HTMLInputElement>();
	// una chat ancora vuota (Ctrl N, l'app che si apre sulla Casa) non è un lavoro: entra nell'elenco al primo invio, come nel percorso
	// (giudizio a P7); con una bozza scritta sì, perché la bozza si ritrova qui
	const conLavoro = $derived(chats.filter((c) => c.messages.length > 0 || !!c.draft?.trim()));
	const trovate = $derived.by(() => {
		const q = cerca.trim().toLowerCase();
		if (!q) return conLavoro;
		return conLavoro.filter(
			(c) =>
				c.title.toLowerCase().includes(q) ||
				(c.projectDir && nomeCartella(c.projectDir).toLowerCase().includes(q)) ||
				(c.progetto?.toLowerCase().includes(q) ?? false) ||
				c.messages.some((m) =>
					m.blocks.some(
						(b) =>
							b.kind === 'text' && [...b.sentences, b.draft].join(' ').toLowerCase().includes(q)
					)
				)
		);
	});
	const progetti = $derived(raggruppa(trovate));

	$effect(() => {
		if (aperto) void tick().then(() => campoCerca?.focus({ preventScroll: true }));
	});
	function chiudi(): void {
		aperto = false;
		onChiuso?.();
	}
	function tasti(e: KeyboardEvent): void {
		if (e.key === 'Escape' && !e.defaultPrevented && !menuAperto && !confermaAperta) {
			e.preventDefault();
			chiudi();
		}
	}
	/**
	 * Cambiare chat mentre l'AI lavora nella chat aperta la ferma (#99, #308): prima lo si dice (E6 del disegno), e
	 * «Cambia lo stesso» va. Fra le chat dell'elenco, solo quando il lavoro è qui; «Nuova chat» e Ctrl N vanno subito.
	 */
	function scegli(id: string): void {
		if (agenteLavora && id !== currentId) {
			avvisa(
				m.elenco_lavora_qui({ nome: nomeAi || m.elenco_l_ai() }),
				m.elenco_lavora_qui_frase(),
				{ dura: 9000, azione: { nome: m.elenco_cambia_lo_stesso(), fa: () => onScegli?.(id) } }
			);
			return;
		}
		onScegli?.(id);
	}
	function svuota(): void {
		cerca = '';
		campoCerca?.focus({ preventScroll: true });
		annuncia(m.elenco_ricerca_svuotata());
	}

	// ---------- Il menu di una chat ----------
	let menuAperto = $state(false);
	let chatMenu = $state<Chat | null>(null);
	let ancoraMenu = $state<HTMLElement>();
	function apriMenu(chat: Chat, ancora: HTMLElement) {
		chatMenu = chat;
		ancoraMenu = ancora;
		menuAperto = true;
	}

	// ---------- Rinomina sul posto ----------
	let inModifica = $state<string | null>(null);
	let bozza = $state('');
	let campo = $state<HTMLInputElement>();
	async function modifica(chat: Chat) {
		menuAperto = false;
		inModifica = chat.id;
		bozza = chat.title;
		await tick();
		campo?.focus();
		campo?.select();
	}
	async function fine(salva: boolean, fuoco = true) {
		const id = inModifica;
		if (!id) return;
		const chat = chats.find((c) => c.id === id);
		const soloChat =
			!!chat?.projectDir && chats.filter((c) => c.projectDir === chat.projectDir).length === 1;
		let fatto: void | Promise<void> = undefined;
		if (salva && bozza.trim() && bozza.trim() !== chat?.title) {
			fatto = onRinomina?.(id, bozza.trim());
			annuncia(
				soloChat
					? m.elenco_rinominata_cartella({ nome: bozza.trim() })
					: m.elenco_rinominata({ nome: bozza.trim() })
			);
		} else if (!salva) annuncia(m.elenco_nome_lasciato());
		inModifica = null;
		if (fuoco) {
			const riga = () =>
				document
					.querySelector<HTMLElement>(`[data-chat="${CSS.escape(id)}"]`)
					?.focus({ preventScroll: true });
			await tick();
			riga();
			// se anche la cartella prende il nome nuovo, il progetto cambia chiave e le sue righe si ridisegnano dopo che
			// la cartella è stata rinominata: il fuoco, che stava sulla riga di prima, andava a chi aveva aperto l'elenco
			// (il campo, sotto) o su «Chiudi» (giudizio a G2-2). Si rimette sulla riga nuova.
			if (fatto) {
				await fatto;
				await tick();
				if (document.activeElement?.getAttribute('data-chat') !== id) riga();
			}
		}
	}
	function tastiModifica(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			void fine(true);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			void fine(false);
		}
	}

	// ---------- Elimina, con la conferma ----------
	let confermaAperta = $state(false);
	/** La chat è stata eliminata davvero: il fuoco lo decide `eliminaDavvero`. Se no (Annulla, Esc) torna al «…» che l'aveva aperta. */
	let eliminata = false;
	function confermaChiusa(): void {
		if (eliminata) {
			eliminata = false;
			return;
		}
		if (ancoraMenu?.isConnected) ancoraMenu.focus({ preventScroll: true });
	}
	let daEliminare = $state<Chat | null>(null);
	let ancheIFile = $state(false);
	/** Il nome del progetto con gli spazi (A1); le chat di prima, il nome della cartella. */
	const cartellaDaEliminare = $derived(
		daEliminare?.projectDir
			? (chats.find((c) => c.projectDir === daEliminare?.projectDir && c.progetto)?.progetto ??
					nomeCartella(daEliminare.projectDir))
			: ''
	);
	function elimina(chat: Chat) {
		menuAperto = false;
		inModifica = null;
		ancheIFile = false;
		daEliminare = chat;
		confermaAperta = true;
	}
	async function eliminaDavvero() {
		const c = daEliminare;
		if (!c) return;
		// il fuoco va alla chat accanto, o alla ricerca
		const righe = [...document.querySelectorAll<HTMLElement>('.elenco [data-chat]')];
		const i = righe.findIndex((r) => r.dataset.chat === c.id);
		const dopo = (righe[i + 1] ?? righe[i - 1])?.dataset.chat;
		onElimina?.(c.id, ancheIFile);
		annuncia(
			ancheIFile && cartellaDaEliminare
				? m.elenco_eliminata_cartella({ cartella: cartellaDaEliminare })
				: m.elenco_eliminata()
		);
		eliminata = true;
		confermaAperta = false;
		await tick();
		(
			(dopo && document.querySelector<HTMLElement>(`[data-chat="${CSS.escape(dopo)}"]`)) ||
			campoCerca
		)?.focus({ preventScroll: true });
	}
	const fraseElimina = $derived(
		cartellaDaEliminare ? m.elenco_elimina_frase_cartella() : m.elenco_elimina_frase()
	);
	const titoloElimina = $derived(
		/[?!]$/.test(daEliminare?.title ?? '')
			? m.elenco_elimina_titolo_chiuso({ titolo: daEliminare?.title ?? '' })
			: m.elenco_elimina_titolo({ titolo: daEliminare?.title ?? '' })
	);
</script>

{#if aperto}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<aside
		class="elenco"
		aria-label={m.elenco_titolo()}
		onkeydown={tasti}
		use:fuocoCheTorna
		use:tastiElenco={{
			riga: '.elenco__chat',
			principale: 'a[data-chat]',
			accanto: 'button',
			cerca: '#cerca-chat'
		}}
		in:entra
		out:esce
	>
		<div class="elenco__testa">
			<p class="elenco__titolo">{m.elenco_titolo()}</p>
			<button
				type="button"
				class="comando comando--discreto comando--icona"
				aria-label={m.elenco_chiudi()}
				title={m.elenco_chiudi()}
				onclick={chiudi}><Icona nome="chiudi" /></button
			>
		</div>
		<label class="solo-lettore" for="cerca-chat">{m.elenco_cerca()}</label>
		<div class="elenco__cerca-campo">
			<input
				class="elenco__cerca"
				id="cerca-chat"
				type="search"
				placeholder={m.elenco_cerca()}
				autocomplete="off"
				bind:this={campoCerca}
				bind:value={cerca}
			/>
			{#if cerca}
				<button
					type="button"
					class="comando comando--discreto comando--icona elenco__svuota"
					aria-label={m.elenco_svuota_ricerca()}
					onclick={svuota}><Icona nome="chiudi" /></button
				>
			{/if}
		</div>
		<a
			class="elenco__nuova"
			href="#domanda"
			onclick={(e) => {
				e.preventDefault();
				onNuova?.();
			}}><Icona nome="piu" /><span>{m.elenco_nuova_chat()}</span><kbd>Ctrl N</kbd></a
		>
		{#if archivioNonSalva}
			<p class="elenco__archivio" role="alert">
				<b>{m.app_archivio_errore_registro()}</b>
				{m.app_archivio_errore_frase()}
			</p>
		{/if}
		<div class="elenco__lista">
			{#each progetti as p (p.cartella)}
				<section class="elenco__progetto">
					{#if p.cartella}<h3>{p.nome}</h3>{/if}
					{#each p.chats as chat (chat.id)}
						{@const lavora = chat.id === currentId && agenteLavora}
						<div class="elenco__chat" aria-current={chat.id === currentId ? 'true' : undefined}>
							<!-- rinominando, il campo prende il posto del nome e basta: la data e «…» restano dove sono, e le righe sotto non
							     saltano (percorso, `rinomina()`: `nome.replaceWith(input)`; giudizio a P10) -->
							{#snippet stato()}
								<span class="elenco__stato"
									>{#if lavora}<span class="elenco__lavora"
											>{m.elenco_chat_lavora({ nome: nomeAi })}</span
										>{:else if chat.draft?.trim()}{m.elenco_bozza({
											testo: chat.draft.trim()
										})}{:else}{quando(chat.updatedAt)}{/if}</span
								>
							{/snippet}
							{#if inModifica === chat.id}
								<div class="elenco__modifica">
									<input
										class="elenco__rinomina"
										bind:this={campo}
										bind:value={bozza}
										aria-label={m.elenco_nuovo_nome()}
										onkeydown={tastiModifica}
										onblur={() => void fine(true, false)}
									/>
									{@render stato()}
								</div>
							{:else}
								<a
									href="#{chat.id}"
									data-chat={chat.id}
									aria-current={chat.id === currentId ? 'page' : undefined}
									onclick={(e) => {
										e.preventDefault();
										scegli(chat.id);
									}}><span class="elenco__nome">{chat.title}</span>{@render stato()}</a
								>
							{/if}
							<button
								type="button"
								class="comando comando--discreto comando--icona"
								aria-label={m.elenco_azioni_su({ titolo: chat.title })}
								title={m.elenco_azioni()}
								aria-haspopup="dialog"
								aria-expanded={menuAperto && chatMenu?.id === chat.id}
								onclick={(e) => apriMenu(chat, e.currentTarget)}><Icona nome="altro" /></button
							>
						</div>
					{/each}
				</section>
			{/each}
		</div>
		{#if !progetti.length}
			<!-- #441: «Nessuna chat con queste parole.» solo quando c'è una ricerca; senza ricerca l'elenco è vuoto perché non c'è ancora una chat -->
			<p class="elenco__vuoto">{cerca.trim() ? m.elenco_nessuna_chat() : m.elenco_vuoto()}</p>
		{/if}
	</aside>
{/if}

<Menu
	bind:aperto={menuAperto}
	ancora={ancoraMenu}
	etichetta={m.elenco_azioni_sulla_chat()}
	ruolo="dialog"
>
	<button type="button" class="menu__voce" onclick={() => chatMenu && modifica(chatMenu)}
		><span
			><b>{m.elenco_rinomina()}</b><span class="menu__stato">{m.elenco_rinomina_frase()}</span
			></span
		></button
	>
	<button type="button" class="menu__voce" onclick={() => chatMenu && elimina(chatMenu)}
		><span
			><b>{m.elenco_elimina()}</b><span class="menu__stato">{m.elenco_elimina_frase_menu()}</span
			></span
		></button
	>
</Menu>

<Conferma bind:aperta={confermaAperta} onchiudi={confermaChiusa}>
	{#snippet titolo()}{titoloElimina}{/snippet}
	<p class="conferma__frase">
		{fraseElimina}
	</p>
	{#if cartellaDaEliminare}
		<label class="conferma__scelta"
			><input type="checkbox" bind:checked={ancheIFile} />
			{m.elenco_elimina_anche_cartella()}
			<b>{cartellaDaEliminare}</b></label
		>
		{#if ancheIFile}
			<p class="conferma__attenzione">
				{m.elenco_elimina_attenzione()}
			</p>
		{/if}
	{/if}
	{#snippet comandi()}
		<button
			type="button"
			class="comando comando--discreto"
			data-fuoco-qui
			onclick={() => (confermaAperta = false)}>{m.elenco_annulla()}</button
		>
		<button type="button" class="comando comando--pericolo" onclick={eliminaDavvero}
			>{m.elenco_elimina_la_chat()}</button
		>
	{/snippet}
</Conferma>

<style>
	/* il posto del nome mentre si rinomina: lo stesso della riga (`.elenco__chat a`, che vale solo per i link) */
	.elenco__modifica {
		flex: 1;
		min-width: 0;
		display: grid;
		padding: var(--s-2);
	}
	.elenco__modifica :global(.elenco__rinomina) {
		min-width: 0;
	}
</style>
