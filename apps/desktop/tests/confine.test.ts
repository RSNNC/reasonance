import { test, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import Confine from '../src/lib/interfaccia/risultato/Confine.svelte';

/**
 * Il confine fra la chat e il risultato e «Mostra solo la chat» (#418, `interfaccia/risultato/Confine.svelte`): un separatore che si
 * raggiunge con Tab ha sempre il suo nome e il suo valore (WAI-ARIA: `aria-valuenow` è richiesto), subito, anche prima che la
 * pagina abbia un disegno e dove non si vede; il comando ha il suo nome e dice i suoi tasti. La prova gira nella finestra stretta di vitest,
 * dove il disegno li nasconde (telefono): per questo `includeHidden`.
 */

test('il separatore ha il nome e il valore appena nasce, e passa i controlli di accessibilità', async () => {
	const screen = await render(Confine);
	const sep = screen.getByRole('separator', { name: 'Larghezza della chat', includeHidden: true });
	await expect.element(sep).toBeInTheDocument();
	await expect.element(sep).toHaveAttribute('aria-orientation', 'vertical');
	await expect.element(sep).toHaveAttribute('aria-controls', 'turni');
	await expect.element(sep).toHaveAttribute('tabindex', '0');
	for (const a of ['aria-valuenow', 'aria-valuemin', 'aria-valuemax'])
		expect(sep.element().hasAttribute(a), a).toBe(true);
	await expectNoA11yViolations(document.body);
});

test('il comando ha il suo nome e dice i suoi tasti', async () => {
	const screen = await render(Confine);
	const comando = screen.getByRole('button', { name: 'Mostra solo la chat', includeHidden: true });
	await expect.element(comando).toBeInTheDocument();
	expect(comando.element().getAttribute('aria-keyshortcuts')).toMatch(/^(Control|Meta)\+B$/);
	expect(comando.element().querySelector('.confine-comando__nome')?.textContent).toMatch(
		/^Mostra solo la chat( \((Ctrl B|⌘B)\))?$/
	);
});
