/**
 * Estrazione del contesto di un elemento dal DOM (FR3.9a). Funzioni **pure e auto-contenute**:
 * non referenziano niente di esterno (solo `el`, i parametri e i global del DOM/`CSS`), perché
 * il loro sorgente viene serializzato (`.toString()`) e iniettato nell'anteprima da
 * `edit-bridge.ts`. Per la stessa ragione `describeElement` riceve il costruttore di selettore
 * come parametro invece di richiamare `cssSelector` per nome (i nomi di modulo non sopravvivono
 * alla minificazione una volta stringificati).
 */
import type { ElementContext } from './messages';

/** Selettore CSS best-effort: `#id` se presente, altrimenti percorso breve `tag.class:nth-of-type`. */
export function cssSelector(el: Element): string {
	if (!el || el.nodeType !== 1) return '';
	const parts: string[] = [];
	let node: Element | null = el;
	let depth = 0;
	while (node && node.nodeType === 1 && node.tagName.toLowerCase() !== 'html' && depth < 6) {
		if (node.id) {
			parts.unshift('#' + CSS.escape(node.id));
			break;
		}
		let seg = node.tagName.toLowerCase();
		const cls = (node.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean);
		if (cls.length) seg += '.' + cls.map((c) => CSS.escape(c)).join('.');
		const parent: Element | null = node.parentElement;
		if (parent) {
			const tag = node.tagName;
			const sameTag = Array.prototype.filter.call(
				parent.children,
				(c: Element) => c.tagName === tag
			) as Element[];
			if (sameTag.length > 1) {
				seg += ':nth-of-type(' + (sameTag.indexOf(node) + 1) + ')';
			}
		}
		parts.unshift(seg);
		node = parent;
		depth++;
	}
	return parts.join(' > ');
}

/** Descrive un elemento: selettore, tag, testo, riquadro e attributi salienti. */
export function describeElement(el: Element, selector: (el: Element) => string): ElementContext {
	const ATTRS = [
		'id',
		'class',
		'role',
		'name',
		'type',
		'href',
		'src',
		'alt',
		'title',
		'placeholder',
		'aria-label',
		'data-testid'
	];
	const attributes: Record<string, string> = {};
	for (const a of ATTRS) {
		const v = el.getAttribute(a);
		if (v != null && v !== '') attributes[a] = v;
	}
	const r = el.getBoundingClientRect
		? el.getBoundingClientRect()
		: { x: 0, y: 0, width: 0, height: 0 };
	const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
	return {
		selector: selector(el),
		tag: el.tagName.toLowerCase(),
		text,
		rect: {
			x: Math.round(r.x),
			y: Math.round(r.y),
			width: Math.round(r.width),
			height: Math.round(r.height)
		},
		attributes
	};
}
