import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * La cartella dove una prova dell'app vera salva la sua foto (`browser.saveScreenshot(percorso)`), creata se manca. WebDriver non la crea:
 * in un clone o in un worktree nuovo `screenshot-app-test/` non esiste (è fuori da git) e la prima prova che ci salva una foto cadeva con
 * «directory (…) doesn't exist» (`file-nelle-risposte`, 9/12/2026, #405). Il percorso relativo si legge dalla cartella di chi lancia le prove,
 * come lo legge `saveScreenshot`.
 */
export function creaLaCartellaDellaFoto(percorso) {
	mkdirSync(dirname(resolve(percorso)), { recursive: true });
}
