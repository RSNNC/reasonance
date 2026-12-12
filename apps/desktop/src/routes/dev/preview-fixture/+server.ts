/**
 * Fixture dell'anteprima per l'harness/E2E, servita **col bridge già iniettato nell'HTML** —
 * esattamente come fa il server Rust (`preview-server`) in produzione.
 *
 * Prima il bridge lo infilava `IframeStage` dal DOM (`contentDocument`), cosa possibile solo
 * stessa-origine: per le pagine di altra origine serviva la webview NATIVA, che su Linux non si
 * posiziona (Tauri #10420). Ora la pagina la serviamo noi e ci mettiamo dentro il bridge, quindi
 * l'iniezione lato DOM non esiste più. Questo endpoint riproduce lo stesso contratto, così l'E2E
 * prova la strada VERA e non una scorciatoia.
 */
import { previewBridgeSource } from '#lib/preview/index.js';
import fixture from './fixture.html?raw';

export const prerender = false;

export function GET(): Response {
	const tag = `\n<script data-reasonance-bridge>\n${previewBridgeSource}\n</script>\n`;
	const html = fixture.includes('</body>')
		? fixture.replace('</body>', `${tag}</body>`)
		: fixture + tag;
	return new Response(html, {
		headers: {
			'content-type': 'text/html; charset=utf-8',
			'cache-control': 'no-store'
		}
	});
}
