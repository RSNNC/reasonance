/**
 * Le righe che `codex login` (codex-cli 0.174.0) ha scritto davvero il 09/12/2026, lanciato come lo lancia Reasonance, con
 * case vuote (nessun account) e senza aprire un browser. Il banco di prova «Collega» le recita al posto della CLI, e le
 * prove le leggono da qui: una frase che la ricetta riconosce deve venire da ciò che la CLI dice, non da ciò che ci
 * aspettiamo che dica. Il link è accorciato (nella riga vera è lungo centinaia di caratteri); la riga `WARNING: proceeding…`
 * che la CLI scrive quando la sua casa sta sotto `/tmp` non c'è, perché in un'installazione vera non compare.
 */

/**
 * Due `codex login` insieme sullo stesso computer (un terminale, un editor, un secondo account in Reasonance): ascoltano
 * sulla stessa porta locale (1455), e il secondo annulla il primo. Queste sono le righe del PRIMO, che esce con codice 1.
 */
export const CODEX_LOGIN_ANNULLATO_PRIMA = [
	'Starting local login server on http://localhost:1455.',
	'If your browser did not open, navigate to this URL to authenticate:',
	'https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_PROVA&state=prova',
	'On a remote or headless machine? Use `codex login --device-auth` instead.'
] as const;
export const CODEX_LOGIN_ANNULLATO_FINE = 'Error logging in: Login cancelled';

/**
 * 1455 e 1457 (la seconda porta che Codex prova) tenute da altri programmi: la CLI non parte, scrive questa riga sola
 * (a chi tiene la 1455 prima chiede di annullarsi, con `GET /cancel`) ed esce con codice 1. Nessun link.
 */
export const CODEX_LOGIN_PORTA_OCCUPATA = 'Error logging in: Port 127.0.0.1:1457 is already in use';
