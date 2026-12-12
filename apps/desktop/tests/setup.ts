import '../src/lib/aspetto/aspetto.css';
import { beforeEach } from 'vitest';

beforeEach(() => {
	try {
		localStorage.clear();
	} catch {
		/* ignore */
	}
	// il tema scuro, come lo scrive l'app quando la persona sceglie «Notte» (aspetto/preferenze.ts)
	document.documentElement.setAttribute('data-tema', 'notte');
	// le prove girano con meno movimento, come Playwright (playwright.config.ts): le transizioni non le rendono ballerine.
	// Le prove del movimento lo tolgono (movimento.test.ts, esempio-nascosto.test.ts)
	document.documentElement.setAttribute('data-movimento', 'ridotto');
	// Sfondo reale del tema sul body (il harness ne mette uno scuro semi-trasparente),
	// così axe valuta il contrasto come nell'app reale.
	document.body.style.setProperty('background-color', 'var(--c-fondo)', 'important');
});
