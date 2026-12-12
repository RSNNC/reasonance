/**
 * File di prova veri per le anteprime dei documenti (#388): PDF, e (con le loro funzioni, più sotto) Word, fogli e file
 * malevoli. Sono **fabbricati a mano**, byte per byte: niente LibreOffice né librerie di scrittura nel contenitore. Funzioni
 * pure (nessun `node:fs`): le usano vitest nel browser, Playwright e `tools/fabbrica-documenti.mjs`, che li scrive su disco
 * per la prova dell'app vera.
 */

import JSZip from 'jszip';

const enc = new TextEncoder();

/** Una stringa PDF fra parentesi: le parentesi e il rovescio con la barra, i caratteri non ASCII in ottale (WinAnsi). */
function stringaPdf(s: string): string {
	let o = '';
	for (const ch of s) {
		const c = ch.codePointAt(0)!;
		if (ch === '(' || ch === ')' || ch === '\\') o += `\\${ch}`;
		else if (c < 32 || c > 126) o += `\\${(c > 255 ? 63 : c).toString(8).padStart(3, '0')}`;
		else o += ch;
	}
	return `(${o})`;
}

export interface OpzioniPdf {
	/** Quante pagine. */
	pagine: number;
	/** Le righe di testo di una pagina (1..pagine). Di serie «Pagina n». */
	testo?: (n: number) => string[];
	/** Misure di una pagina in punti (di serie A4: 595×842). */
	larghezza?: number;
	altezza?: number;
}

/** Un PDF vero (1.4, Helvetica non incorporata: pdf.js la disegna con i suoi caratteri standard). */
export function pdf({ pagine, testo, larghezza = 595, altezza = 842 }: OpzioniPdf): Uint8Array {
	const oggetti: string[] = [];
	// 1 catalogo, 2 elenco delle pagine, 3 carattere; poi per ogni pagina: la pagina (4+2i) e il suo contenuto (5+2i)
	oggetti[1] = '<< /Type /Catalog /Pages 2 0 R >>';
	const kids = Array.from({ length: pagine }, (_, i) => `${4 + 2 * i} 0 R`).join(' ');
	oggetti[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pagine} >>`;
	oggetti[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
	for (let i = 0; i < pagine; i++) {
		const righe = testo ? testo(i + 1) : [`Pagina ${i + 1}`];
		const flusso = [
			'BT /F1 18 Tf 24 TL 56 ' + (altezza - 72),
			'Td',
			...righe.map((r, k) => `${k ? 'T* ' : ''}${stringaPdf(r)} Tj`),
			'ET'
		].join(' ');
		oggetti[4 + 2 * i] =
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${larghezza} ${altezza}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`;
		oggetti[5 + 2 * i] = `<< /Length ${flusso.length} >>\nstream\n${flusso}\nendstream`;
	}
	let corpo = '%PDF-1.4\n%âãÏÓ\n';
	const posizioni: number[] = [];
	for (let n = 1; n < oggetti.length; n++) {
		posizioni[n] = corpo.length;
		corpo += `${n} 0 obj\n${oggetti[n]}\nendobj\n`;
	}
	const xref = corpo.length;
	corpo += `xref\n0 ${oggetti.length}\n0000000000 65535 f \n`;
	for (let n = 1; n < oggetti.length; n++)
		corpo += `${String(posizioni[n]).padStart(10, '0')} 00000 n \n`;
	corpo += `trailer\n<< /Size ${oggetti.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	// i byte sono tutti Latin-1: una stringa JS, un byte per carattere
	return Uint8Array.from(corpo, (c) => c.charCodeAt(0) & 0xff);
}

/** I byte di un testo UTF-8. */
export const utf8 = (s: string): Uint8Array => enc.encode(s);

// ---------- Word (docx): uno zip di XML, scritto a mano ----------

const esc = (t: string) =>
	t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Un PNG vero di un pixel rosso (per un'immagine dentro un documento). */
export const PNG_UN_PIXEL = Uint8Array.from(
	atob(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
	),
	(c) => c.charCodeAt(0)
);

export interface OpzioniDocx {
	/** Un titolo (stile «Titolo 1»). */
	titolo?: string;
	/** Paragrafi di testo; `**così**` = grassetto, `_così_` = corsivo. */
	paragrafi?: string[];
	/** Un elenco puntato. */
	elenco?: string[];
	/** Una tabella (la prima riga in grassetto). */
	tabella?: string[][];
	/** Collegamenti: il testo e dove vanno (anche `javascript:…`). */
	link?: { testo: string; destinazione: string }[];
	/** Un'immagine dentro il testo. */
	immagine?: Uint8Array;
	/** Un'immagine che il documento prende da un indirizzo di rete (riferimento esterno). */
	immagineEsterna?: string;
	/** Testo grezzo da mettere nell'XML così com'è, per i file cattivi (stili di un carattere, riempimenti…). */
	xmlGrezzo?: string;
	/** Quanti paragrafi di riempimento aggiungere (per i documenti lunghissimi). */
	riempimento?: number;
}

const NS =
	'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
	'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
	'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
	'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
	'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

function corsa(t: string): string {
	// **grassetto** e _corsivo_, senza annidare
	return t
		.split(/(\*\*[^*]+\*\*|_[^_]+_)/)
		.filter(Boolean)
		.map((p) => {
			const b = p.startsWith('**');
			const i = !b && p.startsWith('_') && p.endsWith('_') && p.length > 2;
			const testo = b ? p.slice(2, -2) : i ? p.slice(1, -1) : p;
			return `<w:r><w:rPr>${b ? '<w:b/>' : ''}${i ? '<w:i/>' : ''}</w:rPr><w:t xml:space="preserve">${esc(testo)}</w:t></w:r>`;
		})
		.join('');
}

/** Un documento Word vero (docx): lo zip con le sue parti, aperto da docx-preview e, nella forma, da Word. */
export async function docx(o: OpzioniDocx = {}): Promise<Uint8Array> {
	const rels: string[] = [
		'<Relationship Id="rIdStili" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
	];
	let corpo = '';
	if (o.titolo)
		corpo += `<w:p><w:pPr><w:pStyle w:val="Titolo1"/></w:pPr><w:r><w:t>${esc(o.titolo)}</w:t></w:r></w:p>`;
	for (const p of o.paragrafi ?? []) corpo += `<w:p>${corsa(p)}</w:p>`;
	for (const e of o.elenco ?? [])
		corpo += `<w:p><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr><w:r><w:t xml:space="preserve">• ${esc(e)}</w:t></w:r></w:p>`;
	(o.link ?? []).forEach((l, i) => {
		rels.push(
			`<Relationship Id="rIdL${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(l.destinazione)}" TargetMode="External"/>`
		);
		corpo += `<w:p><w:hyperlink r:id="rIdL${i}"><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>${esc(l.testo)}</w:t></w:r></w:hyperlink></w:p>`;
	});
	if (o.tabella)
		corpo +=
			'<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>' +
			o.tabella
				.map(
					(r, i) =>
						'<w:tr>' +
						r
							.map(
								(c) =>
									`<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr><w:p><w:r>${i === 0 ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t>${esc(c)}</w:t></w:r></w:p></w:tc>`
							)
							.join('') +
						'</w:tr>'
				)
				.join('') +
			'</w:tbl><w:p/>';
	if (o.immagine)
		corpo +=
			'<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="1800000" cy="900000"/><wp:docPr id="1" name="Immagine"/>' +
			'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="a.png"/><pic:cNvPicPr/></pic:nvPicPr>' +
			'<pic:blipFill><a:blip r:embed="rIdImg"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
	if (o.immagineEsterna) {
		rels.push(
			`<Relationship Id="rIdEst" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${esc(o.immagineEsterna)}" TargetMode="External"/>`
		);
		corpo +=
			'<w:p><w:r><w:drawing><wp:inline><wp:extent cx="900000" cy="900000"/><wp:docPr id="2" name="Esterna"/>' +
			'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="2" name="e.png"/><pic:cNvPicPr/></pic:nvPicPr>' +
			'<pic:blipFill><a:blip r:link="rIdEst"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
	}
	if (o.immagine)
		rels.push(
			'<Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>'
		);
	if (o.xmlGrezzo) corpo += o.xmlGrezzo;
	for (let i = 0; i < (o.riempimento ?? 0); i++)
		corpo += `<w:p><w:r><w:t>Riga di riempimento numero ${i + 1}, per fare un documento molto lungo.</w:t></w:r></w:p>`;

	const zip = new JSZip();
	zip.file(
		'[Content_Types].xml',
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
			'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
			'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
			'<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'
	);
	zip.file(
		'_rels/.rels',
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
			'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
	);
	zip.file(
		'word/_rels/document.xml.rels',
		`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`
	);
	zip.file(
		'word/styles.xml',
		`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>` +
			'<w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults>' +
			'<w:style w:type="paragraph" w:default="1" w:styleId="Normale"><w:name w:val="Normal"/></w:style>' +
			'<w:style w:type="paragraph" w:styleId="Titolo1"><w:name w:val="heading 1"/><w:basedOn w:val="Normale"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:color w:val="1F3864"/></w:rPr></w:style></w:styles>'
	);
	zip.file(
		'word/document.xml',
		`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${corpo}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`
	);
	if (o.immagine) zip.file('word/media/image1.png', o.immagine);
	return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Il curriculum del percorso (`#curriculum-docx`), come un documento Word. */
export const curriculum = () =>
	docx({
		titolo: 'Maria Rossi',
		paragrafi: [
			'Meccanica di biciclette, **Ciclofficina Rossi**, Bologna',
			'_Esperienze_',
			"Dal 2019 gestisco l'officina: riparazioni, **preventivi** e il sito con i prezzi."
		],
		elenco: ['Italiano, madrelingua', 'Inglese, buono', 'Spagnolo, scolastico'],
		tabella: [
			['Anno', 'Dove', 'Che cosa'],
			['2019', 'Bologna', "Apro l'officina"],
			['2023', 'Bologna', 'Il sito con i prezzi']
		],
		immagine: PNG_UN_PIXEL
	});

/** Un documento che prova ogni via di fuga che conosciamo: tutto ciò che è cattivo deve sparire, il testo resta. */
export const docxCattivo = () =>
	docx({
		titolo: 'Documento cattivo',
		paragrafi: [
			'<script>window.top.sporco = 1</script><img src=x onerror="window.top.sporco = 2">',
			'Testo normale che deve restare.'
		],
		link: [
			{ testo: 'link-javascript', destinazione: 'javascript:window.top.sporco = 3' },
			{
				testo: 'link-data',
				destinazione: 'data:text/html,<script>window.top.sporco = 4</script>'
			},
			{ testo: 'link-file', destinazione: 'file:///etc/passwd' },
			{ testo: 'link-web', destinazione: 'https://cattivo.example/traccia?x=1' }
		],
		immagineEsterna: 'https://cattivo.example/pixel.png',
		xmlGrezzo:
			// un riempimento e un carattere che provano a uscire dal foglio di stile e dall'attributo, e un `<a>` scritto a mano
			'<w:p><w:pPr><w:shd w:val="clear" w:fill="red;background-image:url(https://cattivo.example/sfondo.png)"/></w:pPr>' +
			'<w:r><w:rPr><w:rFonts w:ascii="x;}&lt;/style&gt;&lt;script&gt;window.top.sporco = 5&lt;/script&gt;" w:hAnsi="y"/>' +
			'<w:color w:val="red;background:url(https://cattivo.example/colore.png)"/></w:rPr><w:t>riempimento e carattere cattivi</w:t></w:r></w:p>'
	});

// ---------- Zip cattivi ----------

/** Uno zip di pochi kilobyte che, aperto, pesa `mb` MB (una voce di zeri). */
export async function zipBomba(mb: number, nome = 'word/media/enorme.bin'): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file('[Content_Types].xml', '<Types/>');
	zip.file('word/document.xml', '<w:document/>');
	zip.file(nome, new Uint8Array(mb * 1024 * 1024));
	return zip.generateAsync({
		type: 'uint8array',
		compression: 'DEFLATE',
		compressionOptions: { level: 9 }
	});
}

/** Uno zip con tantissime voci minuscole. */
export async function zipConVoci(n: number): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file('[Content_Types].xml', '<Types/>');
	zip.file('word/document.xml', '<w:document/>');
	for (let i = 0; i < n; i++) zip.file(`word/parte-${i}.txt`, 'x');
	return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

// ---------- Fogli (xlsx, ods) ----------

const colonna = (n: number): string => {
	let s = '';
	for (let i = n + 1; i > 0; i = Math.floor((i - 1) / 26))
		s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
	return s;
};

export interface SchedaFoglio {
	nome: string;
	/** Le righe: testo o numero; `null` = cella vuota. */
	righe: (string | number | null)[][];
	nascosta?: boolean;
	/** Celle in più, scritte a mano: `[riferimento, XML della cella]` (per le formule, le date, i casi estremi). */
	celleGrezze?: [string, string][];
}

/** Uno xlsx vero (testi in riga, numeri): lo zip con le sue parti. */
export async function xlsx(schede: SchedaFoglio[]): Promise<Uint8Array> {
	const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
	const zip = new JSZip();
	zip.file(
		'[Content_Types].xml',
		'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
			'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>'
	);
	zip.file(
		'_rels/.rels',
		'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
	);
	zip.file(
		'xl/workbook.xml',
		`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
			schede
				.map(
					(s, i) =>
						`<sheet name="${esc(s.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"${s.nascosta ? ' state="hidden"' : ''}/>`
				)
				.join('') +
			'</sheets></workbook>'
	);
	zip.file(
		'xl/_rels/workbook.xml.rels',
		'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
			schede
				.map(
					(_, i) =>
						`<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
				)
				.join('') +
			'</Relationships>'
	);
	zip.file(
		'xl/styles.xml',
		`<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${NS}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>`
	);
	schede.forEach((s, i) => {
		let righe = '';
		s.righe.forEach((r, ri) => {
			const celle = r
				.map((v, ci) =>
					v === null
						? ''
						: typeof v === 'number'
							? `<c r="${colonna(ci)}${ri + 1}"><v>${v}</v></c>`
							: `<c r="${colonna(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`
				)
				.join('');
			righe += `<row r="${ri + 1}">${celle}</row>`;
		});
		for (const [rif, xml] of s.celleGrezze ?? [])
			righe += `<row r="${rif.replace(/\D/g, '')}">${xml}</row>`;
		zip.file(
			`xl/worksheets/sheet${i + 1}.xml`,
			`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${NS}"><sheetData>${righe}</sheetData></worksheet>`
		);
	});
	return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Il foglio dei mesi del percorso (`#spese-foglio`, `totali-per-mese.xlsx`). */
export const totaliPerMese = () =>
	xlsx([
		{
			nome: 'Mesi',
			righe: [
				['mese', 'casa', 'spesa', 'auto', 'bollette', 'svago', 'salute'],
				['gennaio', 720, 402, 251, 298, 96, 40],
				['febbraio', 720, 388, 233, 276, 120, 58],
				['marzo', 720, 431, 219, 188, 104, 61],
				['aprile', 720, 409, 240, 164, 131, 55],
				['maggio', 720, 420, 228, 151, 118, 72]
			]
		},
		{
			nome: 'Categorie',
			righe: [
				['categoria', 'totale'],
				['casa', 3600],
				['spesa', 2050]
			]
		}
	]);

/** Uno xlsx con due celle agli angoli opposti: l'intervallo usato è di 17 miliardi di celle. */
export const xlsxSparso = () =>
	xlsx([
		{
			nome: 'Sparso',
			righe: [['in alto']],
			celleGrezze: [['XFD1048576', '<c r="XFD1048576" t="inlineStr"><is><t>in fondo</t></is></c>']]
		}
	]);

/** Un ods vero (`content.xml` e `mimetype`). */
export async function ods(
	tabelle: { nome: string; righe: (string | number)[][] }[]
): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet', { compression: 'STORE' });
	zip.file(
		'META-INF/manifest.xml',
		'<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>'
	);
	zip.file(
		'content.xml',
		'<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3"><office:body><office:spreadsheet>' +
			tabelle
				.map(
					(t) =>
						`<table:table table:name="${esc(t.nome)}">` +
						t.righe
							.map(
								(r) =>
									'<table:table-row>' +
									r
										.map((v) =>
											typeof v === 'number'
												? `<table:table-cell office:value-type="float" office:value="${v}"><text:p>${v}</text:p></table:table-cell>`
												: `<table:table-cell office:value-type="string"><text:p>${esc(v)}</text:p></table:table-cell>`
										)
										.join('') +
									'</table:table-row>'
							)
							.join('') +
						'</table:table>'
				)
				.join('') +
			'</office:spreadsheet></office:body></office:document-content>'
	);
	return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Un ods che ripete una cella e una riga un miliardo di volte. */
export const odsBomba = () =>
	zipDa({
		mimetype: 'application/vnd.oasis.opendocument.spreadsheet',
		'content.xml':
			'<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><table:table table:name="B"><table:table-row table:number-rows-repeated="1000000000"><table:table-cell table:number-columns-repeated="1000000000" office:value-type="string"><text:p>x</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>'
	});

/** Uno zip con le voci date (nome → testo). */
export async function zipDa(voci: Record<string, string>): Promise<Uint8Array> {
	const zip = new JSZip();
	for (const [n, t] of Object.entries(voci)) zip.file(n, t);
	return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Il CSV della banca del percorso (`movimenti-2026.csv`): punto e virgola, decimali con la virgola. */
export const movimenti = () =>
	utf8(
		'data;descrizione;importo\n02/01/2026;Supermercato;-54,20\n03/01/2026;Stipendio;1850,00\n05/01/2026;Benzina;-62,10\n'
	);

/** Il PDF vecchio del percorso (`curriculum-2019.pdf`). */
export const curriculumVecchio = () =>
	pdf({ pagine: 2, testo: (n) => ['Maria Rossi', `Curriculum 2019, pagina ${n}`] });
