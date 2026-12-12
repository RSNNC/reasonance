import type { Result } from 'axe-core';

/** Formatta le violazioni axe in un messaggio leggibile per i fallimenti di test. */
export function formatViolations(violations: readonly Result[]): string {
	if (violations.length === 0) return 'nessuna violazione';
	return violations
		.map((v) => {
			const nodes = v.nodes
				.map((n) => {
					const summary = n.failureSummary
						? `\n      ${n.failureSummary.replace(/\n/g, '\n      ')}`
						: '';
					return `    ${n.target.join(' ')}${summary}`;
				})
				.join('\n');
			return `  • [${v.impact ?? 'n/a'}] ${v.id} — ${v.help}\n${nodes}\n    → ${v.helpUrl}`;
		})
		.join('\n');
}
