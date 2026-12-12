import { $, expect } from '@wdio/globals';
import { campo, chiudiImpostazioni, impostazioni, nuovaChat, perTesto } from '../aiuti.js';

// Il primo controllo sull'app Tauri reale: si avvia, la webview nativa disegna l'interfaccia e si entra.
describe('Reasonance — app Tauri reale', () => {
	it('si avvia, renderizza nella webview nativa ed entra; «Nuova chat» porta alla casa', async () => {
		// All'avvio l'app sonda le CLI e l'accesso veri (il cancello). Pronta una → la finestra con la domanda.
		const c = await campo();
		await expect(c).toBeExisting();
		await expect($('main#main')).toBeExisting();
		// L'app riapre l'ultima chat dell'archivio (di prova): «Nuova chat» porta alla casa: il titolo è «Nuova chat».
		await nuovaChat();
		await perTesto('h1', 'Nuova chat');
	});

	it('le Impostazioni aperte col clic: il fuoco al titolo, niente anello sulla sezione', async () => {
		// WebKitGTK disegnava l'anello sulla prima sezione anche aprendo col mouse: focusVisible: false non lo conosce
		// (giro estetico, 03/11/2026). Col clic il fuoco va al titolo della finestra, che non ha anello.
		await impostazioni();
		const fuoco = await browser.execute(() => {
			const a = document.activeElement;
			const tab = document.querySelector(
				'dialog.impostazioni .impostazioni__sezioni [aria-current="true"]'
			);
			return {
				id: a?.id ?? '',
				anello: a ? getComputedStyle(a).outlineStyle : '',
				anelloSezione: tab ? getComputedStyle(tab).outlineStyle : ''
			};
		});
		expect(fuoco).toEqual({ id: 'titolo-impostazioni', anello: 'none', anelloSezione: 'none' });
		await chiudiImpostazioni();
	});
});
