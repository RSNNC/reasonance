import { chromium, type FullConfig } from '@playwright/test';

/**
 * Scalda il server di sviluppo prima della prima prova (#409). Vite serve l'app un modulo alla volta e li trasforma alla
 * prima richiesta: la prima pagina dopo l'avvio del server, a freddo, ci mette 4-5 s a comparire (misurato: `Nuova chat`
 * visibile dopo 4,5 s; la stessa pagina a server caldo dopo 1,5 s, e il doppio o il triplo a macchina carica), e
 * l'attesa di serie di `expect` è 5 s. La prima prova di una sessione cadeva sul suo primo controllo («element(s) not
 * found», 6 volte su 6 a macchina carica), qualunque prova fosse. Qui la pagina si carica una volta, fuori dal tempo
 * di qualsiasi prova; poi le prove la trovano calda.
 *
 * Non deve mai far cadere il giro: se la pagina non compare, lo dice e le prove partono lo stesso.
 */
export default async function scaldaIlServer(config: FullConfig): Promise<void> {
	// ogni server delle prove (l'app compilata e, per le prove che entrano nei sorgenti, quello di sviluppo)
	const indirizzi = [
		...new Set(config.projects.map((p) => p.use.baseURL).filter((u): u is string => !!u))
	];
	if (!indirizzi.length) return;
	const browser = await chromium.launch();
	try {
		for (const baseURL of indirizzi) {
			try {
				const page = await browser.newPage();
				await page.goto(baseURL);
				await page
					.getByRole('heading', { level: 1, name: 'Nuova chat' })
					.waitFor({ timeout: 120_000 });
				await page.close();
			} catch (e) {
				console.warn(
					`scalda-il-server: ${baseURL} non è comparsa, le prove partono a freddo (${String(e)})`
				);
			}
		}
	} finally {
		await browser.close();
	}
}
