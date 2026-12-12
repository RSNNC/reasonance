/**
 * Le scelte d'aspetto della persona (Impostazioni · Aspetto) diventano gli attributi del disegno su `<html>` (porting,
 * PIANO §2.3). Le chiavi di `localStorage` restano quelle di sempre, così chi usa già l'app non perde nessuna scelta:
 *
 * | chiave                | valori                      | attributo (`token.css`)                              |
 * | --------------------- | --------------------------- | ---------------------------------------------------- |
 * | `reasonance-theme`    | `system` · `light` · `dark` | nessuno · `data-tema="giorno"` · `data-tema="notte"` |
 * | `reasonance-contrast` | `system` · `more` · `normale` | nessuno · `data-contrasto="alto"` · `"normale"`    |
 * | `reasonance-motion`   | `system` · `reduce`         | nessuno · `data-movimento="ridotto"`                 |
 * | `reasonance-calm`     | `off` · `on`                | nessuno · `data-tranquilla`                          |
 *
 * Con «Come il computer» non si scrive niente: i fogli seguono le media query del sistema dal vivo. La misura del testo
 * (`data-misura`) la scrive `preferences.svelte.ts`. Lo stesso conto, prima del primo disegno, lo fa lo script di
 * `app.html`: `preferenze-migrazione.test.ts` li confronta.
 */

export type ThemePreference = 'system' | 'light' | 'dark';
export type MotionPreference = 'system' | 'reduce';
/**
 * `normale` (D19, come nel disegno: «Più contrasto» si spegne anche quando lo chiede il computer): il contrasto normale
 * anche se il sistema chiede di più. Valore nuovo e compatibile: le chiavi di prima restano valide.
 */
export type ContrastPreference = 'system' | 'more' | 'normale';
/** La modalità tranquilla (#83): meno movimento ed effetti. Non è una scelta del sistema: acceso o spento. */
export type CalmPreference = 'off' | 'on';

const TEMA = 'reasonance-theme';
const MOVIMENTO = 'reasonance-motion';
const CONTRASTO = 'reasonance-contrast';
const TRANQUILLA = 'reasonance-calm';

function leggi<T extends string>(chiave: string, valori: readonly T[], altrimenti: T): T {
	try {
		const v = localStorage.getItem(chiave);
		return v !== null && (valori as readonly string[]).includes(v) ? (v as T) : altrimenti;
	} catch {
		return altrimenti;
	}
}

function scrivi(chiave: string, valore: string): void {
	try {
		localStorage.setItem(chiave, valore);
	} catch {
		/* storage non disponibile: la scelta vale finché l'app resta aperta */
	}
}

function attributo(nome: string, valore: string | null): void {
	const r = document.documentElement;
	if (valore === null) r.removeAttribute(nome);
	else r.setAttribute(nome, valore);
}

export const getStoredPreference = (): ThemePreference =>
	leggi(TEMA, ['system', 'light', 'dark'], 'system');
export const getStoredMotion = (): MotionPreference =>
	leggi(MOVIMENTO, ['system', 'reduce'], 'system');
export const getStoredContrast = (): ContrastPreference =>
	leggi(CONTRASTO, ['system', 'more', 'normale'], 'system');
export const getStoredCalm = (): CalmPreference => leggi(TRANQUILLA, ['off', 'on'], 'off');

/**
 * Il tema: `data-tema` quando la persona ha scelto, niente quando segue il computer. Anche `color-scheme` (le barre di
 * scorrimento e i controlli del browser) segue la scelta; con «Come il computer» vale quello di `app.html`
 * (`<meta name="color-scheme" content="light dark">`).
 */
export function applyTheme(pref: ThemePreference): void {
	attributo('data-tema', pref === 'system' ? null : pref === 'light' ? 'giorno' : 'notte');
	document.documentElement.style.colorScheme = pref === 'system' ? '' : pref;
}
export function applyMotion(pref: MotionPreference): void {
	attributo('data-movimento', pref === 'reduce' ? 'ridotto' : null);
}
export function applyContrast(pref: ContrastPreference): void {
	attributo('data-contrasto', pref === 'more' ? 'alto' : pref === 'normale' ? 'normale' : null);
}
export function applyCalm(pref: CalmPreference): void {
	attributo('data-tranquilla', pref === 'on' ? '' : null);
}

export function setPreference(pref: ThemePreference): void {
	applyTheme(pref);
	scrivi(TEMA, pref);
}
export function setMotion(pref: MotionPreference): void {
	applyMotion(pref);
	scrivi(MOVIMENTO, pref);
}
export function setContrast(pref: ContrastPreference): void {
	applyContrast(pref);
	scrivi(CONTRASTO, pref);
}
export function setCalm(pref: CalmPreference): void {
	applyCalm(pref);
	scrivi(TRANQUILLA, pref);
}

/** Rimette le scelte salvate (le ha già scritte `app.html` prima del primo disegno: questa è la rete di sicurezza). */
export function initPreferenze(): void {
	applyTheme(getStoredPreference());
	applyMotion(getStoredMotion());
	applyContrast(getStoredContrast());
	applyCalm(getStoredCalm());
}
