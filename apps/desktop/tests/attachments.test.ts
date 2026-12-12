import { test, expect } from 'vitest';
import {
	modelAcceptsImages,
	isAcceptedImage,
	modelAcceptsPdf,
	classifyFile,
	foldTextDocuments,
	attachmentAccept,
	type DocAttachment
} from '../src/lib/chat/attachments';

test('#58 gating vision: abbonamento sempre sì; API per-provider (conservativo)', () => {
	expect(modelAcceptsImages('subscription', undefined, undefined)).toBe(true);
	expect(modelAcceptsImages(undefined, undefined, undefined)).toBe(true);
	expect(modelAcceptsImages('api', 'anthropic', 'claude-3-5-haiku')).toBe(true);
	expect(modelAcceptsImages('api', 'google', 'gemini-2.5-flash')).toBe(true);
	expect(modelAcceptsImages('api', 'openai', 'gpt-4o')).toBe(true);
	// o1-mini/o3-mini sono solo testo → off.
	expect(modelAcceptsImages('api', 'openai', 'o3-mini')).toBe(false);
	// compatibili a supporto incerto → off finché non verificato.
	expect(modelAcceptsImages('api', 'groq', 'llama-4-scout')).toBe(false);
});

test('#58 isAcceptedImage: solo formati immagine comuni', () => {
	const f = (type: string) => ({ type }) as File;
	expect(isAcceptedImage(f('image/png'))).toBe(true);
	expect(isAcceptedImage(f('image/jpeg'))).toBe(true);
	expect(isAcceptedImage(f('image/webp'))).toBe(true);
	expect(isAcceptedImage(f('image/gif'))).toBe(true);
	expect(isAcceptedImage(f('application/pdf'))).toBe(false);
	expect(isAcceptedImage(f('image/svg+xml'))).toBe(false);
});

test('#58 gating PDF: abbonamento sì; API solo Anthropic/Gemini/OpenAI-vision', () => {
	expect(modelAcceptsPdf('subscription', undefined, undefined)).toBe(true);
	expect(modelAcceptsPdf(undefined, undefined, undefined)).toBe(true);
	expect(modelAcceptsPdf('api', 'anthropic', 'claude-opus-4-8')).toBe(true);
	expect(modelAcceptsPdf('api', 'google', 'gemini-3.5-flash')).toBe(true);
	expect(modelAcceptsPdf('api', 'openai', 'gpt-5.5')).toBe(true);
	expect(modelAcceptsPdf('api', 'openai', 'o3-mini')).toBe(false);
	// Compatibili (Chat Completions): niente PDF nativo.
	expect(modelAcceptsPdf('api', 'groq', 'llama-4-scout')).toBe(false);
});

test('#58 classifyFile: immagine, PDF, testo (per estensione), non supportato', () => {
	const f = (type: string, name: string) => ({ type, name }) as File;
	expect(classifyFile(f('image/png', 'foto.png'))).toBe('image');
	expect(classifyFile(f('application/pdf', 'doc.pdf'))).toBe('pdf');
	// PDF anche per sola estensione (type vuoto).
	expect(classifyFile(f('', 'doc.pdf'))).toBe('pdf');
	// Testo: per estensione nota anche senza MIME.
	expect(classifyFile(f('', 'main.rs'))).toBe('text');
	expect(classifyFile(f('text/csv', 'dati.csv'))).toBe('text');
	// Binario non gestito.
	expect(classifyFile(f('application/zip', 'archivio.zip'))).toBe('unsupported');
});

test('#58 foldTextDocuments: i file di testo si piegano nel prompt come sezioni recintate', () => {
	const docs: DocAttachment[] = [
		{ kind: 'text', name: 'app.log', mediaType: 'text/plain', size: 3, text: 'boom' },
		{ kind: 'pdf', name: 'x.pdf', mediaType: 'application/pdf', size: 9, data: 'AAAA' }
	];
	const out = foldTextDocuments('aiutami', docs);
	expect(out).toContain('aiutami');
	expect(out).toContain('Attached file: app.log');
	expect(out).toContain('boom');
	// Il PDF NON entra nel testo (viaggia come documento).
	expect(out).not.toContain('x.pdf');
	// Senza file di testo, il prompt resta invariato.
	expect(foldTextDocuments('ciao', [])).toBe('ciao');
});

test('#58 attachmentAccept: testo sempre; immagini/PDF secondo le capacità', () => {
	const full = attachmentAccept({ images: true, pdf: true });
	expect(full).toContain('image/png');
	expect(full).toContain('application/pdf');
	expect(full).toContain('text/*');
	expect(full).toContain('.rs');
	const textOnly = attachmentAccept({ images: false, pdf: false });
	expect(textOnly).not.toContain('image/png');
	expect(textOnly).not.toContain('application/pdf');
	expect(textOnly).toContain('text/*');
});
