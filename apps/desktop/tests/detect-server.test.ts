import { test, expect } from 'vitest';
import { detectLocalUrl } from '../src/lib/preview/detectServer';

// Righe REALI dalla sessione dell'utente (screenshot del collaudo 0.0.31).
test('pesca l’URL dal testo dell’assistente', () => {
	expect(detectLocalUrl('**Aprila qui:** http://localhost:8000')).toBe('http://127.0.0.1:8000');
	expect(detectLocalUrl('La pagina è online: http://127.0.0.1:5173/index.html')).toBe(
		'http://127.0.0.1:5173'
	);
});

test('pesca l’URL dal comando del tool (anche dal curl di verifica)', () => {
	expect(
		detectLocalUrl('sleep 1; curl -s -o /dev/null -w "%{http_code}" http://localhost:8000')
	).toBe('http://127.0.0.1:8000');
});

test('ricava la porta dai comandi che avviano un server senza stampare l’URL', () => {
	expect(detectLocalUrl('cd /tmp/p && python3 -m http.server 8000 &')).toBe(
		'http://127.0.0.1:8000'
	);
	expect(detectLocalUrl('npm run dev -- --port 5173')).toBe('http://127.0.0.1:5173');
	expect(detectLocalUrl('PORT=3000 npm start')).toBe('http://127.0.0.1:3000');
	expect(detectLocalUrl('npx http-server ./dist -p 8080')).toBe('http://127.0.0.1:8080');
});

test('0.0.0.0 e [::1] si raggiungono da loopback', () => {
	expect(detectLocalUrl('Serving on http://0.0.0.0:8000')).toBe('http://127.0.0.1:8000');
	expect(detectLocalUrl('Listening on http://[::1]:8080')).toBe('http://127.0.0.1:8080');
});

/**
 * ⚠️ REGRESSIONE del collaudo 0.0.33: normalizzavamo su `localhost`, che risolve **sia** in
 * `127.0.0.1` **sia** in `::1`. Col server legato alla sola IPv4 (`python -m http.server`, il caso
 * dello screenshot) il proxy finiva su `::1` e falliva: «il server dell'anteprima non risponde»
 * mentre il server era acceso. L'URL che consegniamo al proxy non dev'essere MAI ambiguo.
 */
test('mai `localhost` nell’URL consegnato al proxy: è ambiguo (IPv4/IPv6)', () => {
	const casi = [
		'**Aprila qui:** http://localhost:8000',
		'python3 -m http.server 8000',
		'npm run dev -- --port 5173'
	];
	for (const c of casi) {
		expect(detectLocalUrl(c)).not.toContain('localhost');
	}
});

test('niente falsi positivi su testo qualunque', () => {
	expect(detectLocalUrl('Ho creato index.html con lorem ipsum.')).toBeUndefined();
	expect(detectLocalUrl('mkdir -p src/components')).toBeUndefined(); // `-p` senza porta
	expect(detectLocalUrl('vai su https://example.com')).toBeUndefined(); // non è locale
	expect(detectLocalUrl('')).toBeUndefined();
});

test('URL locale senza porta → non aggancia (la 80 non è un dev-server)', () => {
	expect(detectLocalUrl('vedi http://localhost/')).toBeUndefined();
});
