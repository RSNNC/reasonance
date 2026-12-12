// Harness VISIVO/UX della schermata "Anteprima": rotta solo client (SPA), non prerenderata.
// Monta il vero <PreviewPanel> con una fixture stessa-origine per gli e2e (Playwright headed) e
// l'ispezione estetica del click-to-edit.
export const prerender = false;
export const ssr = false;
