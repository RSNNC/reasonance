/**
 * Il movimento del livello di ragionamento nella frase della testata (#417, `percorso-v1.8.23`, `percorso/livelli.js`, `Suffisso`): il livello
 * («con Claude · Alto») compare, cambia ed esce in dissolvenza. Tempi e curve si leggono dai token quando il movimento parte; con meno movimento
 * e con la modalità tranquilla i token stessi sono quelli brevi (`--t-dissolvenza` resta una dissolvenza).
 *
 * Il gruppo «Quanto ragiona» dentro il menu non ha un movimento suo nell'app: i livelli sono quelli di quando il menu si è aperto (`ChiLavora.svelte`,
 * come le righe: `righeFerme`), e il menu esce con il gruppo com'era. Il movimento che il disegno gli dà quando i livelli cambiano a menu visibile
 * (si apre e si chiude in altezza, un livello si chiude in larghezza) è nel catalogo del design system.
 */
import { durata, token } from './movimento';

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
