import axe from 'axe-core';
import { WCAG_TAGS, WCAG_AAA_TAGS, type WcagTag } from './wcag-tags';
import { formatViolations } from './format';

export type AxeTarget = Element | Document;

/**
 * Aspetta che le transizioni e le animazioni FINITE in corso arrivino alla fine (#409). axe legge i colori calcolati in
 * quel momento: un testo che cambia colore con `transition: color` (il design system ne ha a decine, `--t-rapido` =
 * 150 ms) è, a metà strada, un colore che non è né quello di prima né quello di dopo, e il contrasto che axe misura è di
 * un colore che nessuno vede mai fermo. Da soli il tempo fra l'azione e il controllo basta quasi sempre; nel giro intero,
 * con tanti file di prova che si dividono la stessa pagina e il suo orologio dei fotogrammi, la transizione era ancora a
 * metà e il controllo cadeva («color-contrast … #636363 su #121212»: colori che nel tema scuro non esistono).
 * Le animazioni infinite (il «respiro» del segno adesso) non si aspettano: non finiscono mai. Un limite chiude l'attesa.
 */
export async function aspettaCheLeTransizioniFinisano(
	target: AxeTarget = document,
	limiteMs = 3000
): Promise<void> {
	const doc = target instanceof Document ? target : target.ownerDocument;
	const fine = Date.now() + limiteMs;
	const inCorso = () =>
		doc.getAnimations().filter((a) => {
			if (a.playState === 'finished' || a.playState === 'idle') return false;
			return Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity);
		});
	for (let giro = 0; giro < 20 && Date.now() < fine; giro++) {
		const ancora = inCorso();
		if (ancora.length === 0) return;
		const scadenza = new Promise<void>((r) => setTimeout(r, Math.max(0, fine - Date.now())));
		await Promise.race([Promise.allSettled(ancora.map((a) => a.finished)), scadenza]);
	}
}

export interface OpzioniAxe {
	/** Aspetta che le transizioni in corso finiscano prima di leggere i colori (di serie sì). */
	aspettaLeTransizioni?: boolean;
}

/** Esegue axe-core (browser reale) su un nodo, limitato ai tag WCAG indicati. */
export async function axeScan(
	target: AxeTarget = document,
	tags: readonly WcagTag[] = WCAG_TAGS,
	opzioni: OpzioniAxe = {}
): Promise<axe.AxeResults> {
	if (opzioni.aspettaLeTransizioni !== false) await aspettaCheLeTransizioniFinisano(target);
	return axe.run(target, { runOnly: { type: 'tag', values: [...tags] } });
}

/** Asserisce ZERO violazioni a11y. È il gate hard-fail (lancia se trova qualcosa). */
export async function expectNoA11yViolations(
	target: AxeTarget = document.body,
	tags: readonly WcagTag[] = WCAG_TAGS
): Promise<void> {
	const { violations } = await axeScan(target, tags);
	if (violations.length > 0) {
		throw new Error(`Violazioni a11y (WCAG 2.2 AA):\n${formatViolations(violations)}`);
	}
}

/**
 * Asserisce che una specifica regola axe SIA violata.
 * Serve a dimostrare che il gate ha "i denti" (rileva davvero i problemi).
 */
export async function expectA11yViolation(
	target: AxeTarget,
	ruleId: string,
	tags: readonly WcagTag[] = WCAG_TAGS
): Promise<void> {
	const { violations } = await axeScan(target, tags);
	if (!violations.some((v) => v.id === ruleId)) {
		const found = violations.map((v) => v.id).join(', ') || 'nessuna';
		throw new Error(
			`Attesa la violazione "${ruleId}", non trovata. Violazioni presenti: ${found}.`
		);
	}
}

/**
 * Report a11y NON-BLOCCANTE (#101): fotografa lo stato oltre il gate.
 *  - violazioni AAA (`wcag2aaa`): il bersaglio "AAA dove fattibile", misurato;
 *  - `incomplete` del gate AA: i casi che axe NON sa decidere (es. contrasto su
 *    superfici glass/backdrop-filter) — il gate hard li ignora, qui diventano visibili.
 * Non lancia MAI: logga il quadro e lo ritorna (per lo snapshot nei test).
 */
export async function a11yReport(
	target: AxeTarget = document.body
): Promise<{ aaaViolations: axe.Result[]; aaIncomplete: axe.Result[] }> {
	const aaa = await axeScan(target, WCAG_AAA_TAGS);
	const aa = await axeScan(target, WCAG_TAGS);
	const report = { aaaViolations: aaa.violations, aaIncomplete: aa.incomplete };
	const lines: string[] = ['[a11y report — non-bloccante]'];
	lines.push(
		report.aaaViolations.length === 0
			? '  AAA: nessuna violazione rilevata'
			: `  AAA (${report.aaaViolations.length}):\n${formatViolations(report.aaaViolations)}`
	);
	lines.push(
		report.aaIncomplete.length === 0
			? '  AA incomplete: nessun caso indeciso'
			: `  AA incomplete (${report.aaIncomplete.length}):\n${formatViolations(report.aaIncomplete)}`
	);
	console.warn(lines.join('\n'));
	return report;
}
