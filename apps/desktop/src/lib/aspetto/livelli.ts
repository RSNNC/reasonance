/**
 * Il movimento del livello di ragionamento nella frase della testata (#417, `percorso-v1.8.24`, `percorso/livelli.js`, `Suffisso`): il livello
 * («con Claude · Alto») compare, cambia ed esce in dissolvenza. Tempi e curve si leggono dai token quando il movimento parte; con meno movimento
 * e con la modalità tranquilla i token stessi sono quelli brevi (`--t-dissolvenza` resta una dissolvenza).
 *
 * Il gruppo «Quanto ragiona» dentro il menu non ha un movimento suo nell'app: i livelli sono quelli di quando il menu si è aperto (`ChiLavora.svelte`,
 * come le righe: `righeFerme`), e il menu esce con il gruppo com'era. Il movimento che il disegno gli dà quando i livelli cambiano a menu visibile
 * (si apre e si chiude in altezza, un livello si chiude in larghezza) è nel catalogo del design system.
 */
import { durata, ridotto, token } from './movimento';

/** La dissolvenza del livello nella frase: entra (`--t-dissolvenza`), da un livello a un altro il vecchio sfuma in `--t-rapido` e il nuovo entra, esce in `--t-uscita`. */
export function dissolvi(
	el: Element,
	verso: 'entra' | 'esce' | 'cambia',
	fine?: () => void
): Animation {
	const a = el.animate(
		verso === 'entra' ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
		verso === 'entra'
			? { duration: durata('--t-dissolvenza', el), easing: token('--curva-dissolvenza', el) }
			: {
					duration: durata(verso === 'cambia' ? '--t-rapido' : '--t-uscita', el),
					easing: token('--curva-sfuma-via', el),
					fill: 'forwards'
				}
	);
	a.onfinish = () => {
		if (verso !== 'entra') a.cancel();
		fine?.();
	};
	return a;
}

/** Dov'è il comando della frase e quanto è alta la riga che lo porta, prima che il livello compaia o esca. */
export interface FotoFrase {
	comando: HTMLElement;
	frase: HTMLElement;
	sinistra: number;
	alto: number;
	altezza: number;
}

/** La foto di prima (`percorso-v1.8.24`, RG39): si prende prima di cambiare il testo del livello. */
export function fotoFrase(el: Element | undefined): FotoFrase | null {
	const comando = el?.closest('button');
	const frase = comando?.parentElement;
	if (!comando || !frase) return null;
	const r = comando.getBoundingClientRect();
	return { comando, frase, sinistra: r.left, alto: r.top, altezza: frase.offsetHeight };
}

/**
 * Il livello che compare (o esce) fa andare a capo il comando della frase, o lo riporta sulla riga di prima: senza movimento «Claude» saltava sulla riga
 * sotto in un fotogramma e la riga sotto la frase restava tagliata (giudizio #417, M1). La riga cresce (o si accorcia) e il comando scivola dal posto di
 * prima al nuovo, con il tempo e la curva d'entrata dei token; con meno movimento si sposta e basta.
 */
export function scivola(prima: FotoFrase | null): void {
	if (!prima || ridotto() || !prima.comando.isConnected) return;
	const { comando, frase } = prima;
	const r = comando.getBoundingClientRect();
	const dx = prima.sinistra - r.left;
	const dy = prima.alto - r.top;
	const dh = prima.altezza - frase.offsetHeight;
	const opzioni = {
		duration: durata('--t-entrata', comando),
		easing: token('--curva-entrata', comando)
	};
	if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1)
		comando.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], opzioni);
	if (Math.abs(dh) >= 1)
		frase.animate(
			[{ height: `${prima.altezza}px` }, { height: `${frase.offsetHeight}px` }],
			opzioni
		);
}
