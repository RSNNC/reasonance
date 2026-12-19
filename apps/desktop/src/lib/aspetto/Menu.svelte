<!--
	Il menu del design system (componenti/menu.css): nasce dal comando che lo apre e gli sta accanto (al telefono sale dal
	basso, lo fa il foglio); dentro, le voci sono righe intere. Frecce, Home e Fine, la lettera, Tab che gira; Esc e il
	clic fuori lo chiudono e il fuoco torna al comando (aspetto/tastiera.ts). Entra salendo e sfumando, esce sfumando
	(aspetto/transizioni.ts). Scelta una voce il fuoco torna al comando, col mouse e col tocco come con la tastiera
	(`chiudiMenu()` del disegno); chi nasce dal suo gesto (un avviso) aspetta che il menu sia uscito (`menuEsce`).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { tick } from 'svelte';
	import { menu, fuocoCheTorna } from './tastiera';
	import { entra, menuEsce } from './transizioni';
	import { stretta } from './radice';

	let {
		aperto = $bindable(false),
		ancora,
		etichetta,
		ruolo = 'menu',
		id,
		variante,
		children
	}: {
		aperto?: boolean;
		/** Il comando che apre il menu: il menu gli sta accanto, e il fuoco ci torna. */
		ancora?: HTMLElement | undefined;
		etichetta: string;
		/** `dialog` per i menu del disegno che hanno dentro scelte e titoli («Chi lavora con te», «Dove lavoriamo»). */
		ruolo?: 'menu' | 'dialog';
		id?: string | undefined;
		/**
		 * `comandi`: il menu della famiglia della barra (`menu--comandi`: voci su una riga con l'icona davanti, il filetto prima
		 * dell'azione che cambia qualcosa, una nota in fondo), largo quanto le sue voci (#430, il «…» della pagina).
		 */
		variante?: 'comandi' | undefined;
		children: Snippet;
	} = $props();

	let carta = $state<HTMLElement>();
	let x = $state(0);
	let y = $state(0);
	/** L'altezza massima in pixel, solo quando il menu è più alto della finestra e sta accanto al comando o scorre dentro (`menu.css` ha la sua di serie). */
	let altezzaMax = $state<number | undefined>();

	const siVede = (el: HTMLElement): boolean => el.checkVisibility?.() ?? !el.closest('[hidden]');
	/** Il menu si è chiuso per un clic fuori: il fuoco è di ciò che la persona ha scelto, non torna al comando. */
	let chiusoDaFuori = false;
	/** Era aperto all'ultimo giro dell'effetto: dice quando si è appena chiuso (un valore da leggere nel corpo dell'effetto, non nel suo `return`). */
	let eraAperto = false;

	/**
	 * Il menu si è chiuso (da una voce scelta, dal clic sul comando, da chi lo spegne): se il fuoco era dentro il menu o è caduto sul corpo della
	 * pagina (la voce che lo aveva è uscita, `inert`), torna al comando che l'aveva aperto, come con la tastiera e come nel disegno
	 * (`chiudiMenu()`: il fuoco al comando, salvo il clic fuori). Se qualcuno ha già dato il fuoco altrove (un campo, una conferma) non si tocca.
	 */
	function rimettiIlFuoco(): void {
		if (chiusoDaFuori) return;
		const dove = document.activeElement;
		if (!dove || dove === document.body || carta?.contains(dove))
			ancora?.focus({ preventScroll: true });
	}

	function chiudi(): void {
		aperto = false;
		ancora?.focus({ preventScroll: true });
	}

	$effect(() => {
		if (!aperto) {
			if (eraAperto) rimettiIlFuoco();
			eraAperto = false;
			return;
		}
		eraAperto = true;
		chiusoDaFuori = false;
		const r = ancora?.getBoundingClientRect();
		// il menu sta a 0,375 rem dal comando che lo apre, sotto e, se sotto non c'è posto, sopra (`apriMenu` del percorso:
		// `r.bottom + rem() * 0.375`; prima gli stava attaccato, giudizio a P8: 0 px contro 6)
		const stacco = parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.375;
		if (r) {
			x = r.left;
			y = r.bottom + stacco;
		}
		altezzaMax = undefined;
		void tick().then(async () => {
			// il menu resta dentro la finestra: se uscirebbe a destra si sposta; se uscirebbe in basso sale sopra il comando, se ci sta.
			// Un menu più alto della finestra («Chi lavora con te» con cinque AI e il gruppo dei livelli, a 1366×768) non copre mai il comando
			// che l'ha aperto (`percorso-v1.8.24`, RG37): accanto al comando (a destra, o a sinistra), alto quanto la finestra lascia e allineato
			// al comando più in su che serve; se nemmeno così ci sta scorre dentro; se non c'è un lato libero sta sotto il comando e scorre dentro.
			// Il foglio del telefono sta in fondo e ha la sua altezza.
			const c = carta?.getBoundingClientRect();
			const margine = parseFloat(getComputedStyle(document.documentElement).fontSize) / 2;
			if (c && r) {
				// nasce dal bordo sinistro del suo comando; se così uscirebbe dalla finestra si allinea al bordo destro del comando e si
				// apre verso l'interno (#430: il «…» in fondo alla testata; prima il menu andava oltre il comando e oltre la pagina)
				if (c.right > innerWidth - margine)
					x = Math.min(Math.max(margine, r.right - c.width), innerWidth - margine - c.width);
				if (!stretta() && c.bottom > innerHeight - margine) {
					const su = r.top - c.height - stacco;
					if (su >= margine) y = su;
					else {
						const destra = r.right + stacco;
						const sinistra = r.left - stacco - c.width;
						const lato =
							destra + c.width <= innerWidth - margine
								? destra
								: sinistra >= margine
									? sinistra
									: null;
						if (lato !== null) {
							altezzaMax = innerHeight - 2 * margine;
							x = lato;
							await tick();
							const h = carta?.getBoundingClientRect().height ?? c.height;
							y = Math.max(margine, Math.min(r.top, innerHeight - margine - h));
						} else altezzaMax = innerHeight - margine - y;
					}
				}
			}
			// Il fuoco entra sempre nel menu (giudizio #428/#430 I1 e N1): sulla voce scelta, se no sulla prima che si usa, se no sulla
			// prima (anche spenta: si legge perché). Contano solo le voci che si vedono: `focus()` su un elemento nascosto non fa niente
			// e il fuoco resterebbe sul comando (in «Dove lavoriamo» di una chat il radio scelto stava nel gruppo della casa, nascosto).
			const voce = (selettore: string) =>
				[...(carta?.querySelectorAll<HTMLElement>(selettore) ?? [])].find(siVede);
			(
				voce('[aria-checked="true"]:not([aria-disabled="true"])') ??
				voce(
					'button:not([disabled]):not([aria-disabled="true"]), a[href]:not([aria-disabled="true"])'
				) ??
				voce('button:not([disabled]), a[href]')
			)?.focus();
		});
		const fuori = (e: PointerEvent) => {
			const t = e.target as Node;
			if (carta?.contains(t) || ancora?.contains(t)) return;
			chiusoDaFuori = true;
			aperto = false;
		};
		addEventListener('pointerdown', fuori, true);
		return () => removeEventListener('pointerdown', fuori, true);
	});
</script>

{#if aperto}
	<div
		bind:this={carta}
		{id}
		class="menu"
		class:menu--comandi={variante === 'comandi'}
		role={ruolo}
		aria-label={etichetta}
		style:--x="{x}px"
		style:--y="{y}px"
		style:max-height={altezzaMax ? `${altezzaMax}px` : undefined}
		use:menu={{ onesc: chiudi }}
		use:fuocoCheTorna
		in:entra
		out:menuEsce
	>
		{@render children()}
	</div>
{/if}
