/**
 * Tag axe-core per WCAG 2.0 / 2.1 / 2.2 — livelli A e AA.
 * Sono il gate di accessibilità del prodotto (vedi REQUIREMENTS.md §7).
 */
export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;

/**
 * Tag AAA: bersaglio MISURATO, non gate (#101 — decisione "AA hard + AAA misurato").
 * Si usano nel report non-bloccante accanto al gate AA.
 */
export const WCAG_AAA_TAGS = ['wcag2aaa'] as const;

export type WcagTag = (typeof WCAG_TAGS)[number] | (typeof WCAG_AAA_TAGS)[number];
