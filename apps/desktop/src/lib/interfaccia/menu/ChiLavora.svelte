<!--
	«Chi lavora con te» (design system, #menu-ai): sale dall'AI nella frase della testata. Le AI del computer sopra,
	quelle con una chiave sotto; ognuna con il suo stato in parole. L'AI di adesso porta i suoi modelli come scelte con la
	spunta. In una chat già cominciata le altre AI dicono che cosa succede se le si sceglie (#345: la chat continua con
	lei, e nessuna chiede conferma): «riceve le parti principali della chat», o «riceve ciò che è successo intanto» se
	hanno già lavorato nella chat; un'AI da collegare offre «Collega», una da aggiornare «Come si aggiorna». In fondo lo spazio
	della chat e «Collega un'altra AI». Un'AI con più account (#373, C28) ha una riga per account, come ogni AI ha la sua:
	l'account della chat è il primo e porta i modelli (P19: come nel disegno, non a metà elenco), gli altri dicono lo stesso a
	chat cominciata, o «Collega» se manca l'accesso. Scelta un'altra AI il menu esce con le righe di prima: si riscrive quando
	è uscito (`percorso-v1.8.45`: il blocco non diventa Codex mentre sfuma).
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import Menu from '../../aspetto/Menu.svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { stretta } from '../../aspetto/radice';
	import { nomeLivello } from '../../chat/livelli';
	import { statoFerma } from '../../chat/quotaInParole';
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
	import { quota } from '../../transport/quota.svelte';
	import { quantoMancaAUscire } from '../../aspetto/transizioni';
	import { chiaveAi } from '../../chat/modelSelection';
	import Quota from '../quota/Quota.svelte';
	import StatoDellaRiga from '../quota/StatoDellaRiga.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		aperto = $bindable(false),
		ancora,
		opzioni,
		scelto,
		aiDellaChat,
		usate = [],
		conNovita = [],
		sulleAi = false,
		spazio = '',
		inUso = '',
		livelli = [],
		livello = 'default',
		onScegli,
		onLivello,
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
		/** Le AI (e gli account) che hanno già lavorato nella chat, per chiave. */
		usate?: readonly string[];
		/**
		 * …e fra loro quelle che dalla loro ultima volta si sono perse qualcosa: solo loro dicono «riceve ciò che è successo intanto». Un'AI già usata a cui non manca
		 * niente (si è scelta un'altra AI e non si è mandato niente) non dice niente: sarebbe una promessa falsa.
		 */
		conNovita?: readonly string[];
		/** Il menu è stato aperto da «Continua con un'altra AI» (la carta «Resta poco», il limite): il fuoco va alla prima AI dopo quella in uso. */
		sulleAi?: boolean;
		/** Lo spazio della chat in parole («C'è ancora molto spazio in questa chat.»), quando si sa. */
		spazio?: string;
		/** Con «Automatico»: il modello che risponde davvero («Opus 5.5»), appena la CLI lo dice (#202). */
		inUso?: string;
		/** I livelli di ragionamento del modello scelto (#417), come li dice la CLI e senza ciò che non è ragionamento; vuoti = il gruppo non c'è. */
		livelli?: readonly string[];
		/** Il livello che parte: uno di `livelli`, o `default` = Automatico. */
		livello?: string;
		onScegli: (id: string) => void;
		/** Una scelta di «Quanto ragiona»: un livello, o `default`. */
		onLivello?: ((livello: string) => void) | undefined;
		/** «Collega un'altra AI»: le Impostazioni delle AI. */
		onCollega: () => void;
		/** Un'AI (o un suo account, #373) da collegare toccata nel menu: `account` è l'account aggiunto, assente per quello di sempre. */
		onDaCollegare?: ((cli: CliId, account?: string) => void) | undefined;
		onDaAggiornare?: ((cli: CliId) => void) | undefined;
	} = $props();

	/**
	 * Scelta un'altra AI, il menu esce con ciò che aveva davanti: la scelta e l'AI della chat cambiano subito (la testata passa a lei), e il
	 * blocco con i modelli non deve diventare quello nuovo mentre sfuma. Si riscrive quando il menu è uscito. Fra due modelli della stessa
	 * AI non cambia niente: la spunta si sposta subito, com'è sempre stato.
	 */
	let sceltoVisto = $state(untrack(() => scelto));
	let aiVista = $state(untrack(() => aiDellaChat));
	const chiaveDi = (id: string): string | undefined => {
		const o = opzioni.find((x) => x.id === id);
		return o ? chiaveAi(o.selection) : undefined;
	};
	$effect(() => {
		const nuovo = scelto;
		const ai = aiDellaChat;
		untrack(() => {
			if (aperto || chiaveDi(nuovo) === chiaveDi(sceltoVisto) || !chiaveDi(sceltoVisto)) {
				sceltoVisto = nuovo;
				aiVista = ai;
			}
		});
		if (aperto) return;
		const t = setTimeout(() => {
			sceltoVisto = nuovo;
			aiVista = ai;
		}, quantoMancaAUscire() + 30);
		return () => clearTimeout(t);
	});

	const ora = $derived(famiglie(opzioni));
	/**
	 * Le righe non si muovono sotto la mano (`righeFerme`): quelle di quando il menu si è aperto restano com'erano finché è
	 * aperto, e le AI che finiscono il controllo adesso si aggiungono in fondo (sul foglio del telefono, che cresce verso
	 * l'alto, aspettano la prossima apertura). La foto si prende prima del disegno e si toglie alla chiusura.
	 */
	let viste = $state.raw<FamigliaAi[] | null>(null);
	/**
	 * Lo stesso vale per i livelli di «Quanto ragiona» (#417): sono quelli di quando il menu si è aperto. La CLI li dice qualche secondo
	 * dopo l'avvio; un gruppo che arriva a menu aperto spingerebbe giù le righe che la persona sta per toccare (è il difetto di `righeFerme`:
	 * il clic cadeva sulla riga che prendeva il posto). Alla prossima apertura il gruppo c'è.
	 */
	let livelliFermi = $state.raw<readonly string[] | null>(null);
	$effect.pre(() => {
		const sta = aperto;
		untrack(() => {
			viste = sta ? (viste ?? ora) : null;
			livelliFermi = sta ? (livelliFermi ?? livelli) : null;
		});
	});
	const livelliVisti = $derived(livelliFermi ?? livelli);
	const tutte = $derived(viste ? righeFerme(viste, ora, !stretta()) : ora);
	/**
	 * L'account della chat va in cima alle righe della sua AI (il disegno, `disegnaMenu` di `account.js`: il blocco con i modelli
	 * sta dove sta l'AI, e gli altri account le vengono dietro). Le altre AI restano dove sono.
	 */
	function accountDellaChatPerPrimo(voci: FamigliaAi[]): FamigliaAi[] {
		const i = voci.findIndex((f) => f.opzioni.some((o) => o.id === sceltoVisto));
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

	/**
	 * «Continua con un'altra AI» (la carta «Resta poco», l'errore del limite) apre il menu sul gruppo delle AI: il fuoco va alla prima riga dopo
	 * quella in uso che si può scegliere (non un'AI da collegare o da aggiornare), portata in vista; non sul modello scelto, che non serve a chi
	 * vuole cambiare AI (giudizio, 5). Il fuoco di serie del menu lo dà `Menu`: qui si sposta subito dopo.
	 */
	$effect(() => {
		if (!aperto || !sulleAi) return;
		const chiave = gruppi
			.flatMap((g) => g.voci)
			.find(
				(f) => !f.opzioni.some((o) => o.id === sceltoVisto) && !f.daCollegare && !f.daAggiornare
			)?.chiave;
		if (!chiave) return;
		const t = setTimeout(() => {
			const riga = document.querySelector<HTMLElement>(
				`#menu-ai [data-ai="${CSS.escape(chiave)}"]`
			);
			riga?.focus({ preventScroll: true });
			riga?.scrollIntoView({ block: 'nearest' });
		}, 60);
		return () => clearTimeout(t);
	});

	function chiudi(): void {
		aperto = false;
		ancora?.focus({ preventScroll: true });
	}
	function scegli(id: string): void {
		onScegli(id);
		chiudi();
	}
	/** Come ogni scelta del menu, un livello chiude il menu (il fuoco torna al nome dell'AI, che adesso dice il livello). */
	function scegliLivello(l: string): void {
		onLivello?.(l);
		// il segmento si segna (150 ms, `.segmenti`) prima che il menu esca: chiuso nello stesso istante, il ramo che esce non avrebbe più
		// aggiornato la sua spunta e la scelta si sarebbe vista solo nella frase
		void tick().then(chiudi);
	}
	const idNota = 'menu-livelli-nota';
	/**
	 * Al limite la riga non dice «pronta» (#354, decisione 1): dice quando torna, «ferma fino alle 3 · il tuo abbonamento». Vale per ogni
	 * riga di cui la misura dice che una finestra è finita, finché non passa l'ora in cui si rinnova.
	 */
	function fermaFino(f: FamigliaAi): string | undefined {
		const cli = cliDellaFamiglia(f.chiave);
		if (!cli || f.gruppo !== 'computer') return undefined;
		const rinnovo = quota.rinnovoDelLimite(cli, accountDellaFamiglia(f.chiave));
		return rinnovo === undefined ? undefined : statoFerma(rinnovo);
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
		const ferma = fermaFino(f);
		const come = ferma
			? f.account
				? m.menu_chi_ferma_account({ stato: ferma, account: f.account })
				: f.comeTipo === 'abbonamento' || f.comeTipo === 'account'
					? m.menu_chi_ferma_tuo({ stato: ferma, come: f.come })
					: m.menu_chi_ferma({ stato: ferma, come: f.come })
			: f.account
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
		if (f.daCollegare && f.account && cli && aiVista) {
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
			{@const dentro = f.opzioni.some((o) => o.id === sceltoVisto)}
			{@const altrove = !!aiVista && f.chiave !== aiVista}
			{#if dentro && !f.daAggiornare}
				<div class="menu__voce menu__voce--ai">
					<span
						><b>{f.nome}</b><StatoDellaRiga
							testo={stato(f, true)}
							ferma={!!fermaFino(f)}
						/>{#if cliDellaFamiglia(f.chiave)}<Quota
								cli={cliDellaFamiglia(f.chiave)!}
								account={accountDellaFamiglia(f.chiave)}
								annuncia
							/>{/if}</span
					>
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
									aria-checked={o.id === sceltoVisto}
									class="menu__modello"
									onclick={() => scegli(o.id)}>{nomeModello(o)}<Icona nome="spunta" /></button
								>
							{/each}
						</div>
					{/if}
					{#if livelliVisti.length}
						<div class="menu__livelli">
							<p class="menu__livelli-titolo" aria-hidden="true">{m.menu_chi_livelli_titolo()}</p>
							<div
								class="segmenti menu__scala"
								role="radiogroup"
								aria-label={m.menu_chi_livelli_di({ nome: f.nome })}
								aria-describedby={idNota}
							>
								<button
									type="button"
									role="radio"
									aria-checked={livello === 'default'}
									data-livello="default"
									onclick={() => scegliLivello('default')}>{m.menu_chi_livello_automatico()}</button
								>
								{#each livelliVisti as l (l)}
									<button
										type="button"
										role="radio"
										aria-checked={livello === l}
										data-livello={l}
										onclick={() => scegliLivello(l)}>{nomeLivello(l)}</button
									>
								{/each}
							</div>
							<p class="menu__livelli-nota" id={idNota}>{m.menu_chi_livelli_nota()}</p>
						</div>
					{/if}
				</div>
			{:else}
				<button type="button" class="menu__voce" data-ai={f.chiave} onclick={() => tocca(f)}
					><span><b>{f.nome}</b><StatoDellaRiga testo={stato(f)} ferma={!!fermaFino(f)} /></span
					>{#if f.daAggiornare}<span class="menu__nota">{m.menu_chi_come_si_aggiorna()}</span
						>{:else if f.daCollegare}<span class="menu__nota">{m.menu_chi_collega()}</span
						>{:else if altrove && (!usate.includes(f.chiave) || conNovita.includes(f.chiave))}<span
							class="menu__nota"
							data-nota-chat
							>{usate.includes(f.chiave)
								? m.menu_chi_riceve_intanto()
								: m.menu_chi_riceve_la_chat()}</span
						>{/if}{#if f.account && !f.daCollegare && !f.daAggiornare && cliDellaFamiglia(f.chiave)}<Quota
							cli={cliDellaFamiglia(f.chiave)!}
							account={accountDellaFamiglia(f.chiave)}
						/>{/if}</button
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
