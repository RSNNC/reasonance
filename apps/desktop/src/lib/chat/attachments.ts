// Allegati immagine (FR1.9 · #58, solo immagini). L'immagine viaggia come base64 nel
// contratto `ImageAttachment` (mediaType + data) fino ai blocchi-immagine per-provider.
import type { ImageAttachment, DocumentAttachment } from '@reasonance/transport-contract';
import { m } from '../paraglide/messages.js';

/** Numero massimo di immagini per messaggio (limite prudente lato UI). */
export const MAX_ATTACHMENTS = 6;
/** Dimensione massima per immagine: 10 MB (limite comune, sotto il tetto Anthropic/OpenAI). */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** Formati immagine accettati dai modelli vision (i più diffusi). */
const OK_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export function isAcceptedImage(file: File): boolean {
	return file.type.startsWith('image/') && (OK_TYPES.has(file.type) || file.type === 'image/jpg');
}

/** Legge un File immagine come `ImageAttachment` (base64, senza il prefisso data-URL). */
export async function fileToImageAttachment(file: File): Promise<ImageAttachment> {
	const dataUrl = await readAsDataUrl(file);
	const comma = dataUrl.indexOf(',');
	const data = comma >= 0 ? dataUrl.slice(comma + 1) : '';
	// jpg → jpeg (i provider vogliono il media type canonico).
	const mediaType = file.type === 'image/jpg' ? 'image/jpeg' : file.type || 'image/png';
	return { mediaType, data };
}

function readAsDataUrl(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error ?? new Error(m.chat_campo_lettura_fallita()));
		reader.readAsDataURL(file);
	});
}

/**
 * Il modello selezionato accetta immagini? L'abbonamento (CLI) è sempre Claude (vision);
 * per l'API-diretta è un'euristica per-provider (detect API affidabile solo su Anthropic —
 * vedi ricerca #58). Conservativa: nel dubbio, off (niente bottone morto che poi fallisce).
 */
export function modelAcceptsImages(
	channel: 'subscription' | 'api' | undefined,
	provider: string | undefined,
	modelId: string | undefined
): boolean {
	if (channel !== 'api') return true; // abbonamento → Claude, sempre vision
	const id = (modelId ?? '').toLowerCase();
	switch (provider) {
		case 'anthropic':
			return true; // tutti i Claude attuali sono vision
		case 'google':
			return id.includes('gemini'); // le famiglie Gemini attuali sono multimodali
		case 'openai':
			// vision: gpt-4o/4.1/5, o1/o3/o4 — NO o1-mini/o3-mini (solo testo).
			return /gpt-4o|gpt-4\.1|gpt-5|o1|o3|o4/.test(id) && !/o1-mini|o3-mini/.test(id);
		default:
			return false; // groq/cerebras/kimi/qwen/glm/custom: supporto a macchia → off finché non verificato
	}
}

// ── Documenti (PDF + file di testo/codice · #58, opzione «testo ovunque + PDF dove supportato») ──

/** Numero massimo di documenti (PDF/testo) per messaggio. */
export const MAX_DOCS = 6;
/** Un file di testo finisce NEL PROMPT: tetto basso per non gonfiare il contesto. */
export const MAX_TEXT_BYTES = 512 * 1024; // 512 KB

/** Estensioni testuali comuni (codice + dati) accettate e piegate nel prompt come testo.
 *  Molti file di testo arrivano con `File.type` vuoto: l'estensione è il segnale affidabile. */
const TEXT_EXTENSIONS = new Set([
	'txt',
	'md',
	'markdown',
	'csv',
	'tsv',
	'log',
	'json',
	'jsonc',
	'ndjson',
	'yaml',
	'yml',
	'toml',
	'ini',
	'cfg',
	'conf',
	'env',
	'xml',
	'html',
	'htm',
	'css',
	'scss',
	'sass',
	'js',
	'jsx',
	'mjs',
	'cjs',
	'ts',
	'tsx',
	'svelte',
	'vue',
	'py',
	'rb',
	'go',
	'rs',
	'java',
	'kt',
	'kts',
	'c',
	'h',
	'cpp',
	'hpp',
	'cc',
	'cs',
	'php',
	'swift',
	'sh',
	'bash',
	'zsh',
	'fish',
	'ps1',
	'sql',
	'graphql',
	'gql',
	'proto',
	'dockerfile',
	'makefile',
	'gitignore',
	'lua',
	'r',
	'dart',
	'ex',
	'exs',
	'erl',
	'clj',
	'diff',
	'patch'
]);

/** Tipi MIME `application/*` che sono in realtà testo leggibile. */
const TEXTUAL_APP_TYPES = new Set([
	'application/json',
	'application/ld+json',
	'application/xml',
	'application/xhtml+xml',
	'application/javascript',
	'application/x-javascript',
	'application/x-sh',
	'application/x-yaml',
	'application/yaml',
	'application/toml',
	'application/csv',
	'application/sql',
	'application/graphql'
]);

export type FileClass = 'image' | 'pdf' | 'text' | 'unsupported';

function extensionOf(name: string): string {
	const dot = name.lastIndexOf('.');
	if (dot > 0) return name.slice(dot + 1).toLowerCase();
	// File senza estensione ma con nome noto (Dockerfile, Makefile…).
	return name.toLowerCase();
}

function isTextFile(file: File): boolean {
	if (file.type.startsWith('text/')) return true;
	if (TEXTUAL_APP_TYPES.has(file.type)) return true;
	return TEXT_EXTENSIONS.has(extensionOf(file.name));
}

/** Classifica un file scelto/incollato/trascinato: immagine vision, PDF, testo, o non gestito. */
export function classifyFile(file: File): FileClass {
	if (file.type.startsWith('image/')) return isAcceptedImage(file) ? 'image' : 'unsupported';
	if (file.type === 'application/pdf' || extensionOf(file.name) === 'pdf') return 'pdf';
	if (isTextFile(file)) return 'text';
	return 'unsupported';
}

/** Un allegato non-immagine raccolto nel composer.
 *  - `pdf`: `data` è base64 → inviato come blocco documento nativo (gated per-provider);
 *  - `text`: `text` è il contenuto UTF-8 → piegato nel prompt (universale, ogni provider/CLI). */
export type DocAttachment =
	| { kind: 'pdf'; name: string; mediaType: string; size: number; data: string }
	| { kind: 'text'; name: string; mediaType: string; size: number; text: string };

/** Legge un file (già classificato pdf/text) come `DocAttachment`. */
export async function fileToDocAttachment(file: File): Promise<DocAttachment> {
	if (classifyFile(file) === 'pdf') {
		const dataUrl = await readAsDataUrl(file);
		const comma = dataUrl.indexOf(',');
		return {
			kind: 'pdf',
			name: file.name,
			mediaType: 'application/pdf',
			size: file.size,
			data: comma >= 0 ? dataUrl.slice(comma + 1) : ''
		};
	}
	return {
		kind: 'text',
		name: file.name,
		mediaType: file.type || 'text/plain',
		size: file.size,
		text: await file.text()
	};
}

/** Il PDF diventa il `DocumentAttachment` del contratto (base64 + nome). */
export function pdfToDocumentAttachment(
	d: Extract<DocAttachment, { kind: 'pdf' }>
): DocumentAttachment {
	return { mediaType: d.mediaType, data: d.data, name: d.name };
}

/** Estensione → linguaggio del recinto markdown (solo per leggibilità; default vuoto). */
function fenceLang(name: string): string {
	const ext = extensionOf(name);
	const map: Record<string, string> = {
		ts: 'ts',
		tsx: 'tsx',
		js: 'js',
		jsx: 'jsx',
		mjs: 'js',
		cjs: 'js',
		py: 'python',
		rs: 'rust',
		go: 'go',
		java: 'java',
		rb: 'ruby',
		php: 'php',
		sh: 'bash',
		bash: 'bash',
		json: 'json',
		yaml: 'yaml',
		yml: 'yaml',
		toml: 'toml',
		xml: 'xml',
		html: 'html',
		css: 'css',
		scss: 'scss',
		sql: 'sql',
		md: 'markdown',
		csv: 'csv',
		svelte: 'svelte'
	};
	return map[ext] ?? '';
}

/** Piega i file di TESTO nel prompt come sezioni recintate col nome file: universale
 *  (ogni provider e ogni CLI ricevono il contenuto come testo). Immagini e PDF viaggiano
 *  a parte. Ritorna il prompt invariato se non ci sono file di testo. */
export function foldTextDocuments(prompt: string, docs: readonly DocAttachment[]): string {
	const texts = docs.filter(
		(d): d is Extract<DocAttachment, { kind: 'text' }> => d.kind === 'text'
	);
	if (texts.length === 0) return prompt;
	const sections = texts.map(
		(d) => `Attached file: ${d.name}\n\`\`\`${fenceLang(d.name)}\n${d.text}\n\`\`\``
	);
	const body = sections.join('\n\n');
	return prompt ? `${prompt}\n\n${body}` : body;
}

/**
 * Il modello selezionato accetta i PDF (blocco documento nativo)? Solo un sottoinsieme:
 * abbonamento Claude, Anthropic API, Gemini, e i modelli vision di OpenAI. I compatibili
 * (Chat Completions) e le CLI aggiuntive non li prendono → off (rifiuto chiaro a monte).
 */
export function modelAcceptsPdf(
	channel: 'subscription' | 'api' | undefined,
	provider: string | undefined,
	modelId: string | undefined
): boolean {
	if (channel !== 'api') return true; // abbonamento → Claude, prende i PDF
	const id = (modelId ?? '').toLowerCase();
	switch (provider) {
		case 'anthropic':
			return true;
		case 'google':
			return id.includes('gemini');
		case 'openai':
			return /gpt-4o|gpt-4\.1|gpt-5|o1|o3|o4/.test(id) && !/o1-mini|o3-mini/.test(id);
		default:
			return false;
	}
}

/** Stringa `accept` del file-picker in base alle capacità del modello (il testo è sempre). */
export function attachmentAccept(caps: { images: boolean; pdf: boolean }): string {
	const parts: string[] = [];
	if (caps.images) parts.push('image/png', 'image/jpeg', 'image/webp', 'image/gif');
	if (caps.pdf) parts.push('application/pdf', '.pdf');
	parts.push('text/*', ...[...TEXT_EXTENSIONS].map((e) => `.${e}`));
	return parts.join(',');
}
