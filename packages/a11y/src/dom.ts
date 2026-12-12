/**
 * Assertion su layout/ARIA misurate sul DOM REALE (richiedono il browser, non jsdom).
 */

/** WCAG 2.5.8 Target Size — minimo 24px (44px per i controlli primari). */
export function assertTargetSize(el: Element, min = 24): void {
	const r = el.getBoundingClientRect();
	if (r.width < min || r.height < min) {
		throw new Error(
			`Target size ${Math.round(r.width)}×${Math.round(r.height)}px < ${min}px (WCAG 2.5.8).`
		);
	}
}

/**
 * WCAG 2.5.5 (AAA) misurato **col puntatore**, non col righello.
 *
 * `assertTargetSize` misura il riquadro dell'elemento — che è una misura bugiarda in entrambe le
 * direzioni: un pulsante può *sembrare* 44px ed essere coperto da un overlay (non lo colpisci), o
 * *sembrare* 32px ed estendere il bersaglio con uno strato invisibile (lo colpisci benissimo).
 * L'unica verità è: **cosa raccoglie il clic in quel punto?**
 *
 * Sondiamo i quattro estremi del riquadro `min × min` centrato sull'elemento: se tutti e quattro
 * atterrano sull'elemento (o dentro di lui), il bersaglio è davvero grande almeno così.
 */
export function assertPointerTarget(el: Element, min = 44): void {
	const r = el.getBoundingClientRect();
	const cx = r.left + r.width / 2;
	const cy = r.top + r.height / 2;
	const d = min / 2 - 1; // 1px dentro il bordo: sul bordo esatto l'arrotondamento decide a caso
	const punti: [string, number, number][] = [
		['alto-sinistra', cx - d, cy - d],
		['alto-destra', cx + d, cy - d],
		['basso-sinistra', cx - d, cy + d],
		['basso-destra', cx + d, cy + d]
	];
	for (const [dove, x, y] of punti) {
		const hit = document.elementFromPoint(x, y);
		if (!hit || (hit !== el && !el.contains(hit))) {
			throw new Error(
				`Bersaglio < ${min}px (WCAG 2.5.5 AAA): a ${dove} il clic finisce su ` +
					`<${hit?.tagName.toLowerCase() ?? 'niente'}> invece che sul controllo.`
			);
		}
	}
}

/**
 * Una live region per lo streaming è accessibile se è `role="log"` (implica
 * aria-live=polite + aria-atomic=false) oppure dichiara esplicitamente
 * aria-live="polite" senza aria-atomic="true".
 */
export function assertAccessibleLiveRegion(el: Element): void {
	const role = el.getAttribute('role');
	const live = el.getAttribute('aria-live');
	const atomic = el.getAttribute('aria-atomic');
	const ok = role === 'log' || (live === 'polite' && atomic !== 'true');
	if (!ok) {
		throw new Error(
			'Live region non accessibile: usa role="log" oppure aria-live="polite" + aria-atomic="false".'
		);
	}
}

/** Durante lo streaming la region deve esporre `aria-busy="true"`, a riposo "false"/assente. */
export function assertStreamingState(el: Element, streaming: boolean): void {
	const busy = el.getAttribute('aria-busy') === 'true';
	if (busy !== streaming) {
		throw new Error(`aria-busy="${busy}" ma atteso "${streaming}".`);
	}
}
