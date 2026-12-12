# Voce — dettatura, lettura e controllo vocale (Spec #5)

> **Stato: PROPOSTA (2026-07-05).** Consolida la ricerca su motori STT/TTS, integrazione
> Tauri, licenza dei modelli e pilotabilità a voce in un solo documento — l'antidoto alle
> note sparse. Le **decisioni aperte** sono in fondo (§11) e vanno confermate prima di
> implementare. Issue: **#5** (assorbe #80) · Milestone **#10 Accessibilità (gratuita)** ·
> Epica #20 · estende FR7.8 e il §7 a11y di `REQUIREMENTS.md`.

## 1. Cos'è

Tre capacità, **una sola infrastruttura**, tutto **locale/offline** e **gratuito**
(l'accessibilità è un diritto, mai dietro paywall):

- **Dettatura (STT)** — l'utente parla → testo nel composer.
- **Lettura (TTS)** — la risposta di Claude → voce in uscita.
- **Controllo vocale** — l'app pilotabile a mani libere (nomi accessibili + una grammatica
  di comandi in-app).

## 2. Architettura

- **Un unico servizio-voce nativo in Rust.** _Non_ nella webview: le Web Speech API sono un
  vicolo cieco (Linux/WebKitGTK: niente riconoscimento vocale; macOS/WKWebView: negato di
  default in Tauri; Windows/WebView2: riconoscimento via cloud). La frammentazione della
  webview è l'argomento a favore dell'integrazione nativa, non contro.
- **Runtime = `sherpa-onnx`** (binding Rust ufficiale, Apache-2.0): ospita **sia la
  dettatura (Parakeet/Qwen3-ASR) sia la lettura (Supertonic)** con **una sola
  integrazione**. In alternativa, per la dettatura di massima qualità si può scorporare
  `whisper.cpp` nativo (vedi §11.4).
- **Microfono = `cpal`** (ALSA/PipeWire/WASAPI/CoreAudio), non `getUserMedia` (fragile su
  Wayland).
- **Streaming**: chunk audio → callback di segmento → `emit` al frontend.

## 3. Motori (scelta + alternativa sfidata)

### Dettatura (STT)

**Scelta dell'08/12/2026** (il proprietario, dopo le misure sotto; commento in RSNNC/reasonance#352). La lingua la decide
l'app, che la conosce già (`getLocale()`), e **si scarica solo il modello che serve a quella lingua**:

| Ruolo                             | Motore                                            | Note                                                                                                               |
| --------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **25 lingue europee**             | **Parakeet TDT 0.6B v3 int8** (NVIDIA, CC-BY-4.0) | bg hr cs da nl en et fi fr de el hu it lv lt mt pl pt ro sk sl es sv ru uk · 487 MB (465 MiB) da scaricare         |
| **Tutte le altre lingue**         | **Qwen3-ASR 0.6B int8** (Apache-2.0)              | zh ja ko vi ar hi tr… e le lingue che nessuno dei due ha · 879 MB (838 MiB) da scaricare · più lento e più pesante |
| Prima (ripiego, non si offre più) | Whisper small e tiny (MIT)                        | si usano solo se il modello della lingua non c'è ma un Whisper sì; «Elimina» li toglie                             |

La scelta è una funzione pura, uguale in Rust (`stt.rs`, `model_for_language` e `pick_model`) e in TypeScript (`dictation.ts`),
provata sulla stessa tabella (`apps/desktop/tests/fixtures/modello-dettatura.json`). Il codice della lingua si legge a due
lettere (`it-IT`, `pt_BR` e `IT` valgono `it`, `pt`, `it`). Il modello della lingua, se c'è; se no un Whisper installato (small
prima di tiny); se no niente («Per dettare scarica la voce»). Non si ripiega mai sull'altro modello nuovo: Parakeet non sa il
cinese e Qwen3 è più pesante. Oggi l'app ha solo italiano e inglese, quindi in pratica si scarica Parakeet.

**Misure** (08/12/2026; stesso motore dell'app, 4 thread, questa macchina con 12 CPU, un modello alla volta; script e numeri in
`documenti/misure-voce-2026-12/`). Italiano, 150 frasi di FLEURS (2306 s di parlato vero):

| Dettatura             | Parole sbagliate | Tempo per 1 min di parlato | Memoria di picco | Sul disco                 |
| --------------------- | ---------------- | -------------------------- | ---------------- | ------------------------- |
| Whisper tiny (prima)  | 41,6 %           | 3 s                        | 515 MB           | 99 MB                     |
| Whisper small (prima) | 8,8 %            | 18 s                       | 1374 MB          | 359 MB                    |
| Parakeet TDT 0.6B v3  | 4,2 %            | 4 s                        | 1535 MB          | 640 MB (465 da scaricare) |

Quindici lingue (FLEURS, 30 frasi per lingua; parole sbagliate %, a caratteri per zh, ja, ko; «—» = Parakeet non ha la lingua):

|               | it   | en   | es   | fr   | de   | pt   | ru   | pl   | tr   | vi   | ar   | hi    | zh   | ja   | ko   | tempo/min | picco RAM | disco  |
| ------------- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ----- | ---- | ---- | ---- | --------- | --------- | ------ |
| Parakeet v3   | 3,7  | 6,4  | 3,6  | 8,4  | 11,6 | 6,4  | 9,6  | 11,0 | —    | —    | —    | —     | —    | —    | —    | 3 s       | 2,0 GB    | 641 MB |
| Qwen3-ASR     | 9,7  | 5,5  | 6,4  | 14,6 | 22,0 | 11,9 | 25,2 | 52,0 | 28,2 | 14,6 | 33,3 | 25,7  | 10,2 | 12,7 | 4,1  | 18 s      | 3,9 GB    | 954 MB |
| Whisper small | 9,7  | 9,3  | 6,1  | 13,7 | 12,0 | 7,3  | 12,7 | 21,5 | 16,7 | 22,9 | 31,8 | 70,2  | 21,1 | 13,3 | 7,4  | 20 s      | 2,1 GB    | 359 MB |
| Whisper tiny  | 44,1 | 21,9 | 20,7 | 54,3 | 42,0 | 33,5 | 47,4 | 65,9 | 67,6 | 85,1 | 68,4 | 106,9 | 43,1 | 59,9 | 32,1 | 3 s       | 0,7 GB    | 99 MB  |

In italiano Parakeet sbaglia 3,7 parole su 100 (Whisper small 9,7), è circa 6 volte più veloce e ha una memoria simile. Nelle stesse misure c'erano anche Whisper turbo (33 s per minuto, 4,3 GB di picco, 990 MB su disco) e Omnilingual 300M (9 s, 1,8 GB,
350 MB): non sono stati scelti.

**Nell'app, dettatura dal microfono** (`mic.rs` registra al massimo 120 s). **Una dettatura più lunga di 30 s si spezza a una pausa** e i
testi si uniscono (`taglio.rs`, `pezzi_ai_silenzi`, e `stt.rs`, `unisci_testi`; decisione del 08/12/2026, il taglio nel rumore è del
09/12/2026, #407). Un pezzo dura al più 30 s e il taglio cade a metà della pausa più quieta degli ultimi 10 s del pezzo. Sta bene per tutti
i modelli: la memoria e il tempo di Qwen3-ASR e di Parakeet crescevano con l'audio intero, e Whisper legge comunque solo 30 s per volta (130 s
di italiano con Whisper small: 79,8 % di errore in un colpo solo, 6,6 % a pezzi). Il modello si carica una volta sola per dettatura. Una
frase sola (fino a 30 s) non si taglia: è il caso di quasi tutte le dettature.

**Come si trova la pausa** (09/12/2026, #407). La pausa non è «sotto un volume fisso»: con un rumore di fondo (una ventola, la strada, un
caffè) il silenzio non scende sotto nessuna soglia decisa in anticipo, ma resta il punto più quieto di quella registrazione. L'8/12 il
silenzio era quello del VAD della modalità «Conversazione» (RMS sotto 0,015, blocchi di 50 ms, almeno 250 ms), e con un rumore sopra quella
soglia non c'era silenzio e si tagliava a 30 s esatti, a metà di una parola. Ora, in `taglio.rs`: (1) si toglie ciò che sta sotto i 150 Hz
(ronzii, vento e vibrazioni portano energia ma non parlato, e non cambiano fra una pausa e una parola) e si misura l'energia a blocchi di
20 ms; (2) negli ultimi 10 s del pezzo si cerca il tratto di 250 ms il cui blocco più forte è il più debole, cioè il livello più basso a cui
quella registrazione ha un silenzio che vale; (3) quel livello più 3 dB è la soglia di quella finestra, e si taglia a metà del tratto più
lungo che sta sotto. Non c'è mai «nessun silenzio» (c'è sempre un punto più quieto degli altri), quindi il taglio forzato a 30 s non c'è più.
Niente modelli né dipendenze: sono aritmetica sui campioni (a 16, 44,1 e 48 kHz i tagli cadono negli stessi punti). La modalità «Conversazione» (`mic.rs`)
ha la stessa regola relativa per il fine-parlato, più sotto.

Prove dal vivo del motore Rust (sherpa-onnx 2.0.1, `stt.rs`, `collaudo_dal_vivo`; parlato di FLEURS, frasi unite con 0,4 s di
silenzio; **prima** = tutto l'audio in un colpo solo, come fino al 08/12/2026, **dopo** = a pezzi). Un processo per misura; «picco» è
la memoria di picco del processo, che da una prova all'altra cambia anche di 1 GB (per esempio 5,6 e 6,7 GB per le stesse 124 s di
Qwen3 prima dei pezzi). Parakeet, italiano:

| Audio | Errore prima | Errore dopo (pezzi) | Picco prima | Picco dopo | Tempo prima → dopo (carico della macchina) |
| ----- | ------------ | ------------------- | ----------- | ---------- | ------------------------------------------ |
| 12 s  | 4,3 %        | 4,3 % (1)           | 1178 MB     | 1169 MB    | 13,5 → 13,7 s (31)                         |
| 40 s  | 2,5 %        | 3,7 % (2)           | 1455 MB     | 1371 MB    | –                                          |
| 77 s  | 10,8 %       | 3,8 % (3)           | 1809 MB     | 1328 MB    | 23,7 → 23,1 s (24, 21)                     |
| 124 s | 8,0 %        | 3,0 % (5)           | 2418 MB     | 1349 MB    | –                                          |
| 130 s | 9,6 %        | 4,4 % (6)           | 2396 MB     | 1343 MB    | 39,2 → 26,3 s (22, 18)                     |

Qwen3-ASR, cinese (prima con 3072 posizioni e 1536 token nuovi, dopo con 1024 e 600):

| Audio | Errore prima | Errore dopo (pezzi) | Picco prima | Picco dopo | Tempo prima → dopo (carico della macchina) |
| ----- | ------------ | ------------------- | ----------- | ---------- | ------------------------------------------ |
| 11 s  | 0,0 %        | 0,0 % (1)           | 2265 MB     | 1820 MB    | 14,7 → 17,3 s (16, 17)                     |
| 40 s  | 5,7 %        | 5,7 % (2)           | 3243 MB     | 2377 MB    | –                                          |
| 77 s  | 11,2 %       | 11,2 % (3)          | 4637 MB     | 2483 MB    | 69,8 → 53,2 s (14, 18)                     |
| 124 s | 13,0 %       | 12,3 % (5)          | 5555 MB     | 2862 MB    | 209 → 70,5 s (16, 15)                      |
| 130 s | 7,0 %        | 6,8 % (6)           | 6814 MB     | 2453 MB    | 185 → 121 s (25, 25)                       |

Fra parentesi, i pezzi. I tempi sono dell'orologio **su una macchina condivisa con altri lavori** (carico medio fra parentesi, su 12
CPU): i secondi assoluti sono molto più alti che a macchina libera (77 s di cinese: 36 s e 124 s: 75-93 s prima dei pezzi, misurati con la
macchina quasi ferma), conta il rapporto: con i pezzi la dettatura lunga costa meno tempo (Qwen3, 124 s: un terzo) e il picco di memoria
non cresce più con la durata. Parakeet a pezzi è anche più preciso (3-4 % come le frasi sole, non l'8-11 % dell'audio intero). Le
dettature di queste prove hanno silenzi digitali di 0,4 s fra le frasi e nessun rumore di fondo: con il rumore è un'altra prova (qui sotto).

**Il taglio nel rumore** (09/12/2026, RSNNC/reasonance#407). _Parlato:_ le frasi vere di FLEURS (30 per lingua, 15 lingue), ognuna portata allo
stesso livello (RMS 0,05, circa -26 dBFS: le registrazioni di FLEURS hanno livelli molto diversi fra loro, e un rapporto segnale/rumore sul
clip intero ne lascerebbe alcune sepolte, cosa che in una dettatura vera, con una voce e un microfono, non succede), unite in 106 dettature
di 60-140 s con 0,3-0,8 s di silenzio fra una frase e l'altra più quello di testa e di coda che ogni registrazione ha già (e una variante
senza silenzio aggiunto). _Rumore:_ DEMAND (Zenodo 1227121, licenza CC BY 4.0), quattro ambienti registrati veri di 300 s: strada (STRAFFIC),
caffè (PCAFETER), ufficio con le ventole (OOFFICE) e lavatrice (DWASHING), mescolati a 20, 10 e 5 dB sotto la potenza media del parlato
(scaricati in una cartella nuova, md5 del record verificato, letti solo da programmi nostri). _Verità:_ il segnale pulito. Un taglio è «sul
parlato» se entro 50 ms il pulito sta più di 12 dB sopra il rumore di fondo di quella stessa registrazione (stima per eccesso: conta anche un
taglio fra due parole senza una vera pausa); una «parola spezzata» è un taglio che cade fra due token della stessa parola secondo Parakeet
sul pulito, dove il pulito sta più di 6 dB sopra il fondo (stima per difetto: solo in italiano, i token hanno ±80 ms).

Dove cade il taglio: tagli sul parlato, in % (fra parentesi i tagli forzati a 30 s esatti), 106 dettature in 15 lingue, 1300-1424 tagli per
riga. Il «limite» è il taglio nuovo calcolato sul parlato pulito e applicato al rumoroso, cioè il meglio che un taglio può fare.

|                                   | pulito      | 20 dB       | 10 dB        | 5 dB          |
| --------------------------------- | ----------- | ----------- | ------------ | ------------- |
| soglia fissa (fino al 08/12)      | 7,0 % (2 %) | 6,5 % (2 %) | 10,3 % (6 %) | 42,0 % (56 %) |
| taglio nuovo                      | 1,7 % (0 %) | 4,3 % (0 %) | 4,9 % (0 %)  | 6,3 % (0 %)   |
| limite (taglio nuovo, sul pulito) | 1,7 %       | 1,7 %       | 1,7 %        | 1,7 %         |

Per caffè, strada, ufficio e lavatrice a 5 dB (13 lingue) il taglio nuovo sbaglia 11,2 / 4,9 / 5,0 / 1,6 % dei tagli (la soglia fissa 64,9 / 47,3 / 33,2 / 25,3 %):
il caffè è il caso difficile, perché il rumore sono altre voci e nessuna regola sull'energia distingue chi detta da chi sta al tavolo accanto.
**Il volume del microfono** conta per la soglia fissa e non per il taglio nuovo, che misura solo come il parlato sta sopra il rumore (13
lingue, caffè e ufficio, pulito / 20 dB / 5 dB): con il parlato a RMS 0,015 la soglia fissa taglia sul parlato nel 17,7 / 17,7 / 13,3 % dei casi,
a RMS 0,0075 (un microfono debole: tutto sta sotto la soglia, il «silenzio» è ovunque e si taglia a metà della finestra) nel 57,6 / 58,9 / 57,7 %,
e a RMS 0,15 (un microfono forte) forza il 8 / 14 / 100 % dei tagli; il taglio nuovo fa 1,3 / 3,9 / 8,0 % a ogni volume.

Con i due modelli, sulle stesse dettature rumorose, trascritte a pezzi con il taglio vecchio, con il taglio nuovo e con il limite (stesso
audio rumoroso, tagli calcolati sul pulito). Parakeet in italiano: 4 dettature, 4 rumori, 16 prove per ogni livello di rumore e 4 nel pulito
(errore = parole sbagliate; «sul parlato» = tagli sul parlato su tagli totali; «errori vicino a un taglio» = errori di trascrizione entro
due parole da un punto di giunzione, ogni 10 tagli).

| Parakeet, italiano                      | pulito  | 20 dB    | 10 dB    | 5 dB                  |
| --------------------------------------- | ------- | -------- | -------- | --------------------- |
| errore, soglia fissa                    | 3,7 %   | 3,9 %    | 3,6 %    | 5,4 %                 |
| errore, taglio nuovo                    | 3,9 %   | 4,1 %    | 3,8 %    | 4,5 %                 |
| errore, limite                          | 3,9 %   | 3,4 %    | 3,3 %    | 4,2 %                 |
| sul parlato, soglia fissa               | 3 su 15 | 12 su 60 | 10 su 60 | 30 su 52 (28 forzati) |
| sul parlato, taglio nuovo               | 0 su 15 | 4 su 60  | 3 su 60  | 10 su 62              |
| parole spezzate (stima), soglia fissa   | 0       | 0        | 1        | 10                    |
| parole spezzate (stima), taglio nuovo   | 0       | 2        | 1        | 1                     |
| errori vicino a un taglio, soglia fissa | 1,3     | 1,3      | 1,9      | 6,2                   |
| errori vicino a un taglio, taglio nuovo | 0,0     | 1,2      | 0,8      | 1,5                   |

A 5 dB la soglia fissa forza 28 tagli su 52 a 30 s esatti e sbaglia di più (5,4 %, il taglio nuovo 4,5 %, il limite 4,2 %); a coppie sulla
stessa dettatura il taglio nuovo guadagna 0,95 ± 0,27 punti (meglio in 12 prove su 16, peggio in 3), e gli errori vicino a un taglio passano da
6,2 a 1,5 ogni 10 tagli. A 20 e 10 dB e nel pulito i due danno lo stesso errore (differenze a coppie −0,19 ± 0,31, −0,25 ± 0,25 e
−0,26 ± 0,80 punti: nessuna misurabile): **il taglio nuovo non peggiora il caso senza rumore**, e fa tagli migliori (3 su 15 sul parlato
nel pulito prima, 0 adesso, perché a questo livello di parlato la soglia fissa scambia per silenzio anche qualche pausa fra due parole). Con le pause
corte (nessun silenzio aggiunto fra le frasi, una dettatura detta d'un fiato) il quadro è lo stesso: a 5 dB 5,6 % contro 4,7 % (+0,83 ± 0,50), tagli
sul parlato 23 su 50 contro 8 su 60, errori vicino a un taglio 6,4 contro 0,7. **Quanto pesa un taglio sbagliato è poco, e il rumore dell'errore è
grande**: spostare i tagli del limite di ±0,1 s dentro la stessa pausa cambia l'errore di una dettatura di 1,0-1,5 punti con Parakeet e 0,3-1,0 con Qwen3 (scarto tipo, senza
nessuno spostamento medio), quanto la differenza fra i due tagli a 20 e 10 dB; per questo contano le medie su 16 prove e i tagli (dove cadono),
non una dettatura sola.

Qwen3-ASR in cinese: 3 dettature, 3 rumori (caffè, strada, ufficio), 9 prove per livello e 3 nel pulito, errore a caratteri.

| Qwen3-ASR, cinese         | pulito  | 20 dB   | 10 dB   | 5 dB                |
| ------------------------- | ------- | ------- | ------- | ------------------- |
| errore, soglia fissa      | 8,0 %   | 8,4 %   | 8,7 %   | 8,9 %               |
| errore, taglio nuovo      | 8,8 %   | 8,4 %   | 8,9 %   | 8,9 %               |
| errore, limite            | 8,8 %   | 8,5 %   | 9,0 %   | 9,3 %               |
| sul parlato, soglia fissa | 0 su 10 | 0 su 30 | 2 su 29 | 7 su 25 (8 forzati) |
| sul parlato, taglio nuovo | 0 su 11 | 0 su 33 | 1 su 29 | 1 su 28             |

Nel cinese nessuna differenza è misurabile: le differenze a coppie stanno entro 0,8 punti e dentro l'errore standard (a 5 dB −0,01 ± 0,59), anche
dove la soglia fissa forza 8 tagli su 25. Qwen3 sbaglia da solo l'8-9 % dei caratteri (anche per come scrive i numeri), e
un taglio sbagliato costa pochi caratteri su 600: sotto il rumore di fondo del modello. Il +0,8 del taglio nuovo nel pulito (3 dettature su 3, ma 1,7 punti da una e 0,3 dalle altre)
viene da quattro caratteri dello stesso punto: il riferimento ha «1963», e il modello li scrive in cifre quando il pezzo comincia 0,55 s prima della
frase (il taglio vecchio) e in ideogrammi, «一九六三», quando comincia 0,2-0,4 s prima (il taglio nuovo e i suoi spostamenti di ±0,1 s): una scelta di
stile del modello, non una parola spezzata. **Qwen3 ha perso un pezzo intero** in 2 prove su 90 (due metodi e due rumori
diversi: soglia fissa con caffè a 10 dB, limite con ufficio a 5 dB): il pezzo di 25 s è uscito di 2-4 caratteri invece di ~70, e l'errore di quelle
prove è 31,5 %. Succede a prescindere dal taglio; le due prove sono tolte dalla tabella (con loro l'errore medio a 10 dB è 11,2 / 9,0 / 8,9 % e a
5 dB 8,8 / 8,8 / 11,7 % per soglia fissa / taglio nuovo / limite). Indagato il 09/12 (sezione «Il pezzo che Qwen3-ASR lascia vuoto», sotto): è un
difetto del modello, non dei limiti dell'app (1024 posizioni, 600 token nuovi), e ora l'app lo ripara; con la riparazione le due prove tornano a 8,2 e 7,9 %.

**VAD neurali** (sherpa-onnx, provati e scartati). Silero VAD (644 KB) e TEN VAD (332 KB), con la stessa regola di prima (almeno 250 ms fra due
tratti di parlato, a metà del più lungo; soglia 0,5; 13 lingue, 92 dettature in 13 condizioni per metodo): tagli sul parlato 11,4 / 16,5 / 17,9 / 22,9 % (Silero)
e 14,9 / 15,9 / 20,2 / 23,2 % (TEN) a pulito / 20 / 10 / 5 dB, contro 2,0 / 4,5 / 4,5 / 5,7 % del taglio nuovo sulle stesse lingue; nel caffè a
5 dB 47,1 e 35,6 % contro 11,2 %. Non servono, e fanno peggio anche nel pulito: un VAD neurale dice «qui c'è una voce» (anche quella del caffè)
e lascia fuori il parlato debole, mentre a un taglio serve «qui è più quieto che altrove». Costerebbero un modello in più da scaricare e da
mantenere. Il taglio nuovo costa 49 ms per 106 s di audio a 48 kHz (build release), nulla accanto ai 10-30 s del modello.

**Messa a punto.** Fatta su 13 lingue (non su italiano e cinese, che sono la prova qui sopra), un parametro alla volta: il risultato cambia
poco fra 100 e 300 Hz di taglio, blocchi da 10 a 50 ms, tratti da 200 a 300 ms e margini da 1,5 a 4,5 dB (sul primo giro di dati, senza livelli
uniformi, a 10 dB i tagli sul parlato stanno fra 8,1 e 10,0 %), mentre tratti da 400 ms e margini da 6 dB fanno peggio (11,1 e 12,4 %).
Valori scelti: 150 Hz, 20 ms, 250 ms (come prima), 3 dB. Il passa-alto da 150 Hz fa
guadagnare molto con rumore forte (a 5 dB, senza: 10,9 % di tagli sul parlato invece di 5,7 %; a 10 dB 6,1 invece di 4,5) e costa poco con rumore
leggero (a 20 dB 3,3 invece di 4,5; pulito 1,3 invece di 2,0). Soglie diverse dalla «più quieta più 3 dB» fanno peggio: percentile 10 della
finestra più 6 dB (4,0 / 5,4 / 6,0 / 7,8 %), soglia unica sull'intera dettatura (peggio ancora: sul primo giro di dati 13-20 % contro 3-13 %), e il taglio a 30 s quando la finestra è piatta
(a 5 dB 9,1 e 20,1 % con contrasti minimi di 3 e 6 dB: nelle dettature con molte pause la mediana sta già sul fondo, e la regola scatta
a vuoto). Il taglio non dipende dalla frequenza del microfono: a 16, 44,1 e 48 kHz sei dettature rumorose danno gli stessi tagli al millisecondo.

**Limiti.** Il caffè a 5 dB (11,2 % dei tagli sul parlato, ma 5 volte meno della soglia fissa). Rumori che coprono una pausa per intero (un
camion che passa fra due frasi) non si possono risolvere con l'energia. Non è stato provato con un microfono fisico né con rumori più violenti di
questi quattro, e il parlato è parlato letto (FLEURS), non spontaneo. **Sull'app vera, con un microfono virtuale** (09/12/2026, #385,
`apps/desktop/e2e-tauri/microfono-virtuale.sh`: un server audio PipeWire privato che suona frasi di FLEURS dal dispositivo «default» di ALSA, cioè per
la cattura vera di `mic.rs`), una dettatura di 61 s con la ventola a 0,016 (10 dB sotto il parlato) e una pausa di 2,4 s è stata trascritta
intera con 3 parole sbagliate su 98 (i tagli che `taglio.rs` calcola su quell'audio cadono nelle pause, a 26,7 s e a 49,4 s; uno fisso a 30 s sarebbe
caduto dentro la quarta frase); una frase
sola in una stanza quieta 0 su 18; una stanza vuota «Non ho sentito nulla». Il microfono fisico, la sua scheda e il suo volume restano al proprietario (#385). La modalità «Conversazione» aveva lo stesso difetto della soglia fissa: la sezione che segue.

**Il fine-parlato della Conversazione** (09/12/2026, RSNNC/reasonance#407, seconda parte). La modalità «Conversazione» chiude il turno e lo
manda quando la persona ha smesso di parlare da 1,8 s (§6). Era `RMS ≤ 0,015` a blocchi di 50 ms (`mic.rs`): con un rumore di fondo sopra 0,015
ogni blocco era «parlato» e il turno non si chiudeva mai, con la voce bassa (sotto 0,015) il parlato debole contava come silenzio e il turno
si chiudeva a metà frase, o non si apriva nemmeno. Ora (`fine_parlato.rs`) vale lo stesso principio del taglio, senza modelli né dipendenze:
(1) blocchi da 50 ms, tolta la parte sotto i 150 Hz (stesso filtro di `taglio.rs`), energia in dB lisciata su 150 ms; (2) il **fondo** è il
livello più basso degli ultimi 10 s: scende subito se il rumore cala, e sale in al più 10 s se cresce (una ventola che parte); (3) un blocco è
**parlato** se sta più di 7 dB sopra il fondo, e il turno «ha sentito parlare» solo se in 1,5 s ci sono almeno 10 blocchi di parlato e uno sta
più di 18 dB sopra il fondo (un click, un colpo di tosse, un tasto, una macchina che cambia regime non aprono il turno); (4) dopo aver
sentito parlare, il turno **si chiude** quando 36 blocchi (1,8 s) stanno di fila sotto quel livello, e un suono sopra per 150 ms di fila (anche
un colpo secco) fa ricominciare l'attesa da capo. Il modulo riceve i campioni nuovi a pezzi qualunque, come li dà il microfono, e dice una
volta sola che il turno è finito.

_Come si è misurato._ Turni di due frasi di FLEURS (portate a RMS 0,05) con 0,2-1,0 s di pausa fra l'una e l'altra, 1 s di attesa prima e 6 s
di coda, più il rumore di una stanza (RMS 0,0005) e il rumore vero di DEMAND a 20, 10 e 5 dB sotto il parlato; le pause dentro il turno non superano
1,5 s, quindi chiudere prima della fine del parlato (nel pulito) è sempre un errore. **Giusto** = chiude almeno 1,5 s dopo la fine del parlato;
**troppo presto** = chiude prima (di cui «nel parlato» = prima che il parlato finisca); **mai** = non chiude nei 6 s di coda. Messa a punto su
13 lingue, un parametro alla volta (margine 4-10 dB, finestra del fondo 5-20 s, lisciatura 50-450 ms, prova del parlato); sotto, 15 lingue,
764 turni per cella. Giusti / troppo presto (nel parlato) / mai, in %, con il parlato a RMS 0,05:

|                      | pulito         | 20 dB          | 10 dB           | 5 dB           |
| -------------------- | -------------- | -------------- | --------------- | -------------- |
| soglia fissa (prima) | 94 / 6 (4) / 0 | 95 / 5 (4) / 0 | 22 / 1 (1) / 77 | 2 / 0 (0) / 98 |
| fine-parlato nuovo   | 97 / 3 (2) / 0 | 94 / 3 (3) / 3 | 90 / 4 (3) / 5  | 84 / 7 (4) / 8 |

Sulle due lingue lasciate fuori dalla messa a punto (italiano e cinese, 104 turni per cella) il nuovo fa 92 / 8 (4) / 0, 89 / 7 (4) / 4,
86 / 9 (5) / 6 e 83 / 12 (7) / 5, la soglia fissa 88 / 12 (8) / 0, 88 / 12 (8) / 0, 19 / 1 (1) / 80 e 2 / 0 (0) / 98. Con turni di una frase sola
(1616 per cella): nuovo 99 / 1 (0) / 0, 95 / 1 (0) / 4, 92 / 1 (0) / 7 e 80 / 2 (0) / 17; soglia fissa 98 / 2 (0) / 0, 98 / 2 (0) / 0, 17 / 0 (0) / 83 e
2 / 0 (0) / 98. **Il ritardo** (dalla fine del parlato alla chiusura, mediana dei turni giusti): 1,93 s contro 1,81 s della soglia fissa nel pulito
(90° percentile 2,15 contro 1,98): 0,12 s in più, dei 150 ms di lisciatura.

**Il volume del microfono** conta per la soglia fissa e non per il nuovo, che misura solo come il parlato sta sopra il fondo (stessi turni,
tutto moltiplicato; giusti / troppo presto (nel parlato) / mai, nel pulito e a 10 dB):

| parlato a RMS | soglia fissa, pulito | soglia fissa, 10 dB | nuovo, pulito  | nuovo, 10 dB   |
| ------------- | -------------------- | ------------------- | -------------- | -------------- |
| 0,0075        | 0 / 98 (97) / 2      | 0 / 98 (98) / 1     | 97 / 3 (2) / 0 | 90 / 4 (3) / 5 |
| 0,015         | 43 / 57 (24) / 0     | 48 / 52 (20) / 0    | 97 / 3 (2) / 0 | 90 / 4 (3) / 5 |
| 0,05          | 94 / 6 (4) / 0       | 22 / 1 (1) / 77     | 97 / 3 (2) / 0 | 90 / 4 (3) / 5 |
| 0,15          | 97 / 3 (3) / 0       | 0 / 0 (0) / 100     | 97 / 3 (2) / 0 | 90 / 4 (3) / 5 |

Per rumore, con il parlato a 0,05 (giusti / troppo presto (nel parlato) / mai, a 10 e 5 dB): ufficio 96 / 4 (3) / 0 e 96 / 4 (4) / 0, lavatrice
96 / 3 (3) / 1 e 94 / 4 (3) / 2, strada 88 / 5 (4) / 7 e 82 / 9 (6) / 8, **caffè 81 / 5 (4) / 14 e 65 / 12 (4) / 23** (la soglia fissa: mai
nel 60-100 % dei turni a 10 e 5 dB, con ogni rumore). **Solo rumore, nessuna voce** (360 tratti di 30 s): il turno si apre e si chiude per niente in 13
tratti con il nuovo (3,6 %) e in 30 con la soglia fissa (8,3 %). Senza la prova del parlato (10 blocchi in 1,5 s e un picco di 18 dB sul fondo) il nuovo lo faceva
in più di 8 tratti su 10 (un tasto, il cambio di regime della lavatrice stanno sette dB sopra il fondo); con la prova il parlato vero, che ha
picchi di decine di dB, resta sentito.

_Limiti._ Il caffè a 5 dB (le voci degli altri sono parlato, e nessuna regola sull'energia distingue chi parla al microfono: la sezione «Il brusio» più sotto ci torna); un parlato i cui
picchi non superano di 18 dB il fondo (una voce debole dentro un rumore forte) non apre il turno, e si ferma con il pulsante come prima; le
pause di più di 1,8 s dentro un turno lo chiudono, come da regola. **Sull'app vera, con un microfono virtuale** (09/12/2026, #385, `microfono-virtuale.sh`, dalla cattura di `mic.rs` al testo nel campo e al messaggio
nella chat), un turno si chiude da solo con la ventola a 10 dB (4,3 s dopo la fine del file: 1,8 s di pausa più il modello e l'invio) e con una voce
piano (RMS 0,012 sull'intera frase: 5,7 s; la prova non distingue la vecchia soglia fissa, che le sillabe forti superano lo stesso), e manda la frase giusta; con la sola ventola per sette secondi non si apre né si
chiude niente. Non è stato provato con un microfono fisico né in uno scambio vero (il microfono virtuale non ha scheda, volume né stanza: quelli
sono del proprietario, #385; lo scambio con un'AI vera non si è fatto, il finto modello risponde); il parlato è letto (FLEURS), non spontaneo; il banco è in
`documenti/misure-voce-2026-12/taglio-nel-rumore-2026-12-09/`.

**Il brusio: altre voci attorno** (09/12/2026, RSNNC/reasonance#407, terza parte, ramo `voce/brusio`). Il caso che restava debole: un rumore fatto di altre
voci (un bar, una riunione, un ristorante), dove l'energia non distingue chi detta da chi sta al tavolo accanto. Il fondo della regola di sopra è il
minimo degli ultimi 10 s, e un brusio ondeggia molto sopra il suo minimo (le voci degli altri si fermano di rado tutte insieme): il rumore da solo supera
il fondo di 7 dB per tratti di 150 ms di continuo, l'attesa di 1,8 s si azzera e il turno non si chiude, anche se chi detta ha finito da un pezzo.
Per i sette rumori con voci, a 10 dB, la regola di ieri chiudeva giusto nel 6-92 % dei turni (BAB3 6 %, riunione 11 %).

_Come si è misurato._ Il banco di ieri (stessi turni di FLEURS, stesso `fine_parlato.rs` dentro il banco, riprodotto al turno: caffè a 5 dB uguale al risultato di
ieri) con altri rumori. Quattro ambienti di DEMAND in più (md5 del record verificato, canale 1): ristorante (PRESTO), sala riunioni (OMEETING),
stazione (PSTATION), piazza (SPSQUARE); e due brusii sintetici, BAB3 e BAB8, fatti di 3 e 8 parlatori, ognuno una sequenza di frasi di FLEURS (15 lingue,
pause da 0 a 0,6 s, ±3 dB fra un parlatore e l'altro) sommate per 300 s. In tutto dieci rumori, in due gruppi: **senza voci** (ufficio, lavatrice, strada) e
**con voci** (caffè, ristorante, riunione, stazione, piazza, BAB3, BAB8). Messa a punto su 13 lingue (senza italiano e cinese) e sulla **prima metà**
di ogni registrazione di rumore; **verifica** sulla seconda metà, mai vista, con tutte le 15 lingue e tre tratti di rumore diversi per ogni turno (191 turni
nel pulito, 1719 nelle celle «senza voci», 4011 in quelle «con voci»). Giusti / troppo presto (nel parlato) / mai, in %, con il parlato a RMS 0,05:

|                              | pulito         | senza voci 20 dB | 10 dB           | 5 dB            | con voci 20 dB  | 10 dB           | 5 dB            |
| ---------------------------- | -------------- | ---------------- | --------------- | --------------- | --------------- | --------------- | --------------- |
| soglia fissa (prima di ieri) | 94 / 6 (4) / 0 | 95 / 5 (4) / 0   | 24 / 1 (1) / 75 | 0 / 0 (0) / 100 | 95 / 5 (4) / 0  | 15 / 1 (1) / 84 | 1 / 0 (0) / 99  |
| fine-parlato di ieri         | 97 / 3 (2) / 0 | 96 / 3 (3) / 0   | 95 / 4 (3) / 1  | 92 / 5 (4) / 3  | 70 / 3 (3) / 27 | 63 / 6 (4) / 31 | 38 / 9 (4) / 53 |
| con la via di scampo (oggi)  | 97 / 3 (2) / 0 | 97 / 3 (3) / 0   | 96 / 4 (3) / 0  | 94 / 5 (4) / 1  | 96 / 3 (3) / 1  | 84 / 6 (4) / 10 | 42 / 9 (4) / 49 |

**La regola in più: la via di scampo** (`fine_parlato.rs`, `Parametri::scampo_*`). Chi detta sta vicino al microfono ed è più forte del brusio, e il livello
della sua voce si conosce: è il 90° percentile delle energie lisciate degli ultimi 10 s (ma mai più di 6 dB sopra il livello a cui il turno si è aperto,
cioè il blocco più forte della prova del parlato: un colpo o una musica forte a metà turno non devono alzare il riferimento fino a far passare la voce per
silenzio). Dopo aver sentito parlare, se per **4 s di fila** (80 blocchi, con la stessa tolleranza di 150 ms dell'attesa) l'energia lisciata sta **più di 8 dB sotto**
quel livello, il turno si chiude comunque. L'attesa di 1,8 s non cambia e viene prima: dove chiude lei (pulito, rumori senza voci) la via di scampo non
c'entra, e infatti la chiusura è la stessa al campione (prova unitaria). L'apertura del turno non cambia: 24 aperture a vuoto su 300 tratti di 30 s di solo rumore (8 %, dieci rumori a 20, 10 e 5 dB), le stesse di ieri su questi tratti. Il volume del microfono non conta, come prima (gli stessi turni a RMS 0,0075, 0,015, 0,05 e 0,15 danno gli stessi numeri).

Per rumore, a 10 e a 5 dB (verifica, 573 turni per cella; fine-parlato di ieri → con la via di scampo):

| giusti / presto (nel parlato) / mai | BAB3                     | BAB8                    | riunione                  | caffè                     | ristorante          | stazione            | piazza                  | strada          | ufficio         | lavatrice       |
| ----------------------------------- | ------------------------ | ----------------------- | ------------------------- | ------------------------- | ------------------- | ------------------- | ----------------------- | --------------- | --------------- | --------------- |
| 10 dB                               | 6/1/93 → **69**/1/**30** | 83/9/9 → **91**/9/**1** | 11/1/88 → **65**/1/**34** | 77/4/18 → **93**/4/**3**  | 85/14/1 → 86/14/1   | 88/12/0 → 88/12/0   | 92/4/5 → **96**/4/**0** | 92/5/3 → 94/5/1 | 96/4/0 → 96/4/0 | 97/3/0 → 97/3/0 |
| 5 dB                                | 6/1/94 → 6/1/94          | 34/14/53 → 34/14/53     | 10/0/90 → **31**/0/**69** | 66/7/28 → **72**/7/**21** | 17/12/71 → 17/12/71 | 43/25/32 → 43/25/32 | 89/5/6 → **94**/5/**0** | 86/8/6 → 90/8/2 | 96/4/0 → 96/4/0 | 95/3/2 → 97/3/0 |

Nelle stesse condizioni di ieri (quattro rumori, 191 turni per rumore e 764 per cella riunita, un tratto di rumore per turno): caffè a 10 dB 81 / 5 (4) / 14 → **93** / 5 (4) / **2**, a 5 dB
65 / 12 (4) / 23 → 69 / 12 (4) / 19; strada a 10 dB 88 / 5 / 7 → 94 / 5 / 2, a 5 dB 82 / 9 / 8 → 89 / 9 / 2; i quattro insieme 90 / 4 / 5 → 95 / 4 / 1 (10 dB) e
84 / 7 / 8 → 87 / 7 / 5 (5 dB); pulito 97 / 3 (2) / 0, uguale. Con turni di una frase sola (valori riuniti ufficio, lavatrice, strada; caffè, ristorante, BAB3 e BAB8):
senza voci 98 / 1 / 2 → 99 / 1 / 0 (20 dB), 96 / 1 / 3 → 98 / 1 / 1 (10 dB), 91 / 1 / 8 → 95 / 1 / 3 (5 dB); con voci 71 / 1 / 28 → 98 / 1 / 1, 57 / 3 / 39 → 81 / 3 / 16
e 19 / 4 / 78 → 20 / 4 / 77. **Il ritardo**: i turni che si chiudevano già si chiudono alla stessa ora (mediana 1,93 s dalla fine del parlato nel pulito, 90° percentile 2,17 s;
senza voci a 5 dB 1,91 → 1,92 s); i turni che la via di scampo salva si chiudono dopo **4,0 s** (mediana; 90° percentile 4,2 s a 20 dB, 5,0 s a 10 dB, 5,4 s a 5 dB), non dopo 1,8 s.
Su 12033 turni «con voci» (7 rumori, 3 livelli) la via di scampo ne ha fatti perdere due (chiusi a 0,6 s e a 1,0 s dalla fine, nella riunione) e ne ha salvati 2060.

_Le strade provate e lasciate._ Per capire cosa guardare si è misurato quanto ogni caratteristica di un blocco di 50 ms separa la voce di chi detta (S) dal rumore da solo
nella coda dopo il parlato (N), area sotto la curva ROC (0,5 = niente), con il rumore a 10 / 5 dB: l'energia sul fondo (quella di oggi) dà 0,86 / 0,72 per BAB3, 0,97 / 0,90 per
BAB8, 0,93 / 0,86 per la riunione, 0,98 / 0,94 per il caffè, 0,98 / 0,93 per il ristorante; l'energia **rispetto al livello di chi parla** (la via di scampo) 0,96 / 0,89, 0,97 / 0,90, 0,96 / 0,90,
0,98 / 0,93, 0,97 / 0,91. **La voce, cioè l'armonicità** (picco dell'autocorrelazione fra 80 e 400 Hz) dà 0,58 / 0,52 per BAB3, 0,75 / 0,68 per BAB8, 0,68 / 0,65 per la riunione,
0,82 / 0,78 per il caffè, e combinata con l'energia peggiora (caffè a 5 dB 0,92 contro 0,94): non separa chi parla vicino dal brusio, perché anche il brusio è fatto di voci. Poi, sul fine-parlato:
(a) **la dominanza al posto dell'attesa** (soglia = livello di chi parla meno D, per ogni blocco; metà di messa a punto): con D = 10 dB, con voci a 10 dB 86 % giusti ma pulito 79 % e senza voci 82 %, perché le ultime sillabe e i
passaggi piani di una frase stanno sotto; con un tetto di +4 / +8 / +12 dB oltre i 7 di margine sul fondo: pulito 96 / 96 / 95 %, con voci a 10 dB 76 / 82 / 85 % (la via di scampo, sulla stessa metà: 87 % senza costo nel pulito);
(b) **la via di scampo più svelta** (2,2-3 s, D da 6 a 10): con voci a 10 dB 79-91 %, ma pulito 68-96 % e fino a 32 % di turni chiusi troppo presto, perché dentro un turno ci sono passaggi piani di 2-3 s
(a 3 s e D = 8: pulito 95 / 5 (3) / 0); a 4 s e D = 8 il pulito resta 98 / 2 (2) / 0 come prima;
(c) **la potenza integrata su 1,8-2,2 s** contro il suo minimo degli ultimi 10 s: chiude dentro il parlato nel 77-92 % dei turni, perché in un parlato continuo di più di 10 s il minimo di una finestra così lunga sta dentro il parlato;
(d) **il fondo come percentile** (10°-50° delle energie, margini da 2 a 5 dB): con voci a 10 dB da 64 a 73 % al massimo, con il pulito che cala da 98 % fino a 8 %;
(e) **un picco più basso per aprire il turno** (12, 14 e 16 dB invece di 18): con voci a 5 dB da 39 a 52-54 % giusti, ma i turni chiusi troppo presto passano da 8 a 14-18 % (da 3 a 6-9 % nel parlato): resta 18 dB;
(f) **un VAD neurale** (sherpa-onnx, già nel crate; 13 lingue, metà del rumore): Silero con soglia 0,8 da solo chiude 93 / 7 (4) / 0 nel pulito (98 / 2 (2) / 0 con l'energia), con voci a 10 dB 55 / 2 (1) / 43 e a 5 dB 32 / 4 (2) / 64
(l'energia 54 / 5 (3) / 42 e 22 / 6 (2) / 72 su quelle celle); riesce dove l'energia non apre il turno (ristorante a 5 dB: 79 % giusti contro 15) e fallisce dove le altre voci sono tutte voci (BAB3 0 %, BAB8 a 10 dB 42 %, riunione 43 %).
(g) **Silero come via di scampo in più** (chiude dopo 4 s di silenzio di Silero, soglia 0,8, o con la regola di oggi, la prima delle due; 126 turni della metà di messa a punto, le prime 10 lingue): pulito 98 / 2 (2) / 0, uguale; senza voci a 5 dB 93 / 6 (4) / 2 → 94 / 6 (4) / 0; con voci a 10 dB 83 / 5 (2) / 12 → 84 / 5 (2) / 12; con voci a 5 dB 28 / 6 (2) / 65 → 41 / 6 (2) / 53.
Il guadagno a 5 dB viene dai turni che l'energia non apre e che Silero apre da sé, e costa: su 300 tratti di 30 s di solo rumore il turno si apre e si chiude per niente in 54 su 210 con voci (25,7 %, contro 11 su 210, 5,2 %) e in 13 su 90 senza voci (come prima).
Se l'apertura la decide l'energia e Silero chiude soltanto, non cambia niente: con voci a 5 dB (caffè, riunione, BAB3, BAB8; 13 lingue) 32 / 5 (1) / 63 con e senza Silero a 4 s, 33 / 5 (1) / 62 a 2,5 s (e il pulito scende a 96 / 4 (2) / 0). Non si adotta: un modello in più da scaricare (644 KB), una conversione a 16 kHz e una seconda strada in `mic.rs`, per due punti al più dove è l'energia a decidere e per tredici dove il costo sono le chiusure a vuoto.

**La dettatura lunga (il taglio) nel brusio: lasciato com'è.** Con gli stessi dieci rumori (15 lingue, 106 dettature) i tagli sul parlato sono, a 20 / 10 / 5 dB, 5,9 / 9,0 / 10,3 % con le voci e 3,5 / 4,0 / 4,5 % senza
(limite sul pulito 1,7 %; la soglia fissa 6,9 / 10,7 / 52,3 % e 6,4 / 10,0 / 34,6 %). Di quelli sbagliati a 5 dB (caffè, ristorante, BAB3, BAB8) solo lo 0,6-1,4 % sta oltre i 25 dB sopra il pavimento e il 3,3-4,8 % fra 18 e 25: la maggior parte (5,6-7,3 %) sta fra 12 e 18 dB,
cioè sul bordo di una parola o in un suo tratto debole. Dieci varianti (blocchi da 20, 40, 60 ms; tratti da 250 e 300 ms; margini da 3 a 5 dB; misura sul blocco più forte o sulla media; passa-alto 150 e 300 Hz; banda 200-3400 Hz) fanno 8,3-9,4 % a 10 dB
e 10,1-11,7 % a 5 dB con le voci (la regola di oggi 9,0 e 10,3 %): nessuna è meglio su tutti e due i livelli, e resta quella di oggi. Silero e TEN (6 lingue, soglie 0,5 e 0,8; caffè, ristorante, BAB3): 24-53 % a 10 dB e 41-63 % a 5 dB, contro 10,6 e 13,1 % della regola di oggi sulle stesse dettature, e 14-27 % nel pulito contro 2,7 %.

_Limiti._ **A 5 dB le voci restano un caso aperto** (42 % giusti, 49 % mai): nel ristorante il turno non si apre nel 69 % dei casi, in BAB8 nel 50 %, in stazione nel 32 % (il parlato non supera di 18 dB il fondo, e la via di scampo non c'entra perché il turno non è cominciato);
in BAB3 e nella riunione il turno si apre quasi sempre (93 %) ma il brusio sta a meno di 8 dB dalla voce e la via di scampo non basta (94 % e 69 % mai); in stazione il 25 % dei turni si chiude troppo presto (il 9 % nel parlato). Si ferma con il pulsante, come prima. **I 4 s**: il turno salvato si chiude dopo 4 s di silenzio, non 1,8. **Un passaggio piano di più di 4 s** dentro un turno
(voce 8 dB sotto il livello normale, nessuna sillaba che lo rialzi) lo chiude a metà: succede solo qui (prova unitaria che lo dichiara), e l'attesa di prima non lo faceva. **Un rumore forte** a metà turno (più forte della voce di 19 dB nella prova unitaria) non alza il riferimento oltre
il tetto; una voce a volume perfettamente fermo, che sta sulla soglia, chiude al più 0,25 s prima della fine. Il brusio sintetico è parlato letto in 15 lingue e DEMAND è una sola registrazione per ambiente; non è stato provato con un microfono vero, con persone vere vicine
al microfono né in uno scambio vero. Il banco è in `documenti/misure-voce-2026-12/brusio-2026-12-09/` (`taglio-prove/` esteso, `script/`, `risultati/`).

**Qwen3-ASR e i limiti.** Il motore parte con 512 posizioni in tutto e 128 token nuovi; l'audio prende ~12,5 posizioni al secondo (375 per
30 s) più ~30 di prompt, il resto è per il testo. Con l'audio intero e quei limiti 77 s e 124 s di cinese danno 8 caratteri (99 % di
errore). Con i pezzi da 30 s bastano molto meno dei 3072/1536 di prima: l'app usa **1024 posizioni e 600 token nuovi**
(`QWEN3_MAX_TOTAL_LEN`, `QWEN3_MAX_NEW_TOKENS`). Il cinese, la lingua più compatta in token, dà lo stesso risultato anche con 512/128
(77 s: 11,2 % con 512/128, 640/250, 768/300 e 1024/600); ma in 30 s di una lingua con più token per parola (hindi, arabo) 128 token nuovi
non bastano. Il margine costa poco: il picco (77 s) è 2314 MB con 512, 2363 con 640, 2417 con 768 e 2483 con 1024 posizioni.

**Il pezzo che Qwen3-ASR lascia vuoto** (09/12/2026, seguito di RSNNC/reasonance#407). _Il difetto._ Nelle misure del taglio nel rumore Qwen3-ASR ha
trascritto due pezzi di 25 s di cinese con 2 e 3 lettere invece di 63 («提纲», «scaletta»; «提问题：», «fai una domanda»): chi detta perde una frase intera e non
se ne accorge, perché il resto del testo c'è. Succede con il motore dell'app com'è (sherpa-onnx 2.0.1, decodifica a scelta del massimo) e si ripete identico:
riprodotto sugli stessi campioni, e sui due pezzi ritagliati in file a sé (`documenti/misure-voce-2026-12/qwen3-pezzo-vuoto-2026-12-09/audio/`), con 1, 2, 4 e 8 fili: non dipende dai fili né da un'aritmetica diversa.

_La causa, per esclusione_ (stesso pezzo di parlato nei due casi: il secondo della dettatura `2n`, che comincia con «这被称为化学物质的 pH 值»):

| Ipotesi                                       | Esito                                                                                                                                                                                                                                                     |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| i limiti di token (1024 posizioni, 600 nuovi) | no: il modello genera 2-3 token e chiude con il suo segno di fine, lontano dal limite                                                                                                                                                                     |
| il pezzo è troppo lungo                       | no: 25 s, come i pezzi sani (20-30 s)                                                                                                                                                                                                                     |
| silenzio o rumore in testa                    | no: i due pezzi cominciano con 3,2 e 1,6 s senza parlato, ma 270 dei 386 pezzi hanno più di 1 s di testa e solo questi due sono vuoti                                                                                                                     |
| il taglio o il rumore                         | no: quel parlato viene bene in 28 delle altre 30 prove della dettatura (9 rumori e il pulito, 3 metodi di taglio, tagli uguali o di poco diversi); i due casi hanno tagli e rumori diversi                                                                |
| la lingua                                     | in parte: con la lingua data al modello nel prompt (`language Chinese`) i due pezzi vengono (2 su 2); ma l'app non la dà: Qwen3 la riconosce da sé, e darla cambierebbe ogni trascrizione, anche per chi detta in una lingua diversa da quella dell'app   |
| il punto di partenza                          | **sì**: spostando l'inizio da −1 a +2,7 s o la fine da −3 a +1 s il testo c'è (18 spostamenti su 18, sui due casi); 110 trascrizioni dello stesso pezzo con l'inizio da −0,5 a +0,5 s, nel pulito e in 9 rumori: una sola vuota, quella senza spostamento |

È una biforcazione del modello decisa dall'audio al campione: per questo suono la prima parola che scrive è un titolo e subito dopo chiude. L'app non c'entra con
la scelta (decodifica deterministica, `temperature` 1e-6), e basta cambiare l'audio di 0,1 s perché non succeda: nelle misure 2 pezzi su 386, nel pezzo di prova
nessuno dei 109 spostamenti. Non si elimina senza cambiare modello; si può riconoscere e ripetere.

_La rete_ (`stt.rs`, `ritrascrivi_se_quasi_vuoto`; `taglio.rs`, `secondi_di_parlato` e `meta_alla_pausa`). Un pezzo è **quasi vuoto** se ha almeno 4 s di parlato e meno
di 1 carattere (lettera o cifra) per secondo di parlato. Il «parlato» è misurato come il taglio, senza modelli: blocchi da 20 ms, tolti i 150 Hz, che stanno più di
10 dB sopra il silenzio di quel pezzo (il suo tratto di 250 ms più quieto). Un pezzo quasi vuoto si **ritrascrive in due metà**, divise a metà della pausa più quieta del
suo terzo centrale, e i due testi si uniscono; il risultato vale solo se ha più caratteri del primo tentativo, e si prova una volta sola per pezzo. L'app scrive su
stderr una riga con i numeri (mai il testo) quando scatta. Non serve altro: lo spostamento dei bordi cambia l'audio e il modello esce dalla biforcazione.

Come si è scelta la soglia (caratteri per secondo di parlato, 10 dB sopra il silenzio):

| Che cosa                                                                    | Caratteri al secondo   |
| --------------------------------------------------------------------------- | ---------------------- |
| i due pezzi vuoti di Qwen3 (cinese)                                         | 0,14 e 0,35            |
| 358 pezzi sani di Qwen3 (cinese, con almeno 4 s di parlato)                 | da 1,98                |
| testo detto, 30 frasi FLEURS pulite per lingua: cinese                      | da 2,09                |
| hindi, coreano, giapponese                                                  | da 3,9, 4,1 e 4,8      |
| 263 pezzi sani di Qwen3 in giapponese, coreano, hindi e arabo (prove sopra) | da 2,8, 3,2, 7,5 e 6,3 |
| le altre 11 lingue (ar de en es fr it pl pt ru tr vi), il minimo di ognuna  | da 7,1 a 12,1          |
| Parakeet, italiano, 1338 pezzi (con e senza rumore)                         | da 6,8                 |

La soglia, 1 carattere al secondo, sta a metà del minimo del cinese (la lingua più rada) e a tre volte il più alto dei due vuoti. Contro il rumore: con la sola strada o la
sola lavatrice (DEMAND, 12 finestre da 25 s ciascuna) il rumore conta in media 2,8 e 4,4 s di «parlato» (fino a 9,7 e 12,4 s), con il caffè 0,7 s e con l'ufficio 0,4 s; una
finestra di solo rumore forte può dunque superare i 4 s e far scattare la rete, che costa una trascrizione di troppo (il testo nuovo vale solo se ha più caratteri).
Al contrario, con il rumore vicino al parlato se ne conta meno (ufficio a 5 dB: 14,6 s su 25; caffè a 10 dB: 8,5 s), e i due casi scattano lo stesso. La misura costa circa 4 ms per un pezzo da 25 s (una passata dei campioni, build release).

_Prima e dopo_ (le stesse 90 prove del cinese e, per giapponese, coreano, hindi e arabo, 3 dettature con il pulito e 3 rumori a 10 e 5 dB: 21 prove ciascuna, ma hindi 11 e arabo 6 perché la macchina era sotto carico e Qwen3 in hindi costa 5 minuti di CPU per prova; «prima» = il testo di
`decodifica_a_pezzi` senza la rete, «dopo» = con la rete; stessi pezzi, stessi tagli, stessa macchina; un processo e una copia di Qwen3 alla volta):

| Qwen3-ASR  | Prove   | Pezzi             | Prove con un pezzo vuoto | Errore medio prima → dopo | Pezzi ritrascritti | CPU per prova prima → dopo |
| ---------- | ------- | ----------------- | ------------------------ | ------------------------- | ------------------ | -------------------------- |
| cinese     | 90      | 407 (386 diversi) | 2 → 0                    | 9,22 → 8,70 %             | 2                  | 98,0 → 98,4 s              |
| giapponese | 21      | 91                | 0 → 0                    | 11,72 → 11,72 %           | 0                  | 107,7 → 107,7 s            |
| coreano    | 21      | 105               | 0 → 0                    | 6,55 → 6,55 %             | 0                  | 126,5 → 126,5 s            |
| hindi      | 11 / 21 | 55                | 0 → 0                    | 24,01 → 24,01 %           | 0                  | 312,0 → 312,0 s            |
| arabo      | 6       | 27                | 0 → 0                    | 29,94 → 29,94 %           | 0                  | 121,7 → 121,7 s            |

Nel cinese, per condizione, l'errore medio prima → dopo è 8,52 → 8,52 % nel pulito, 8,44 → 8,44 a 20 dB, 9,68 → 8,82 a 10 dB e 9,78 → 8,90 a 5 dB.

Nel cinese il «prima» è identico alla misura del 09/12 in tutte le 90 prove (la decodifica è deterministica), e la rete cambia esattamente le due prove vuote
(31,5 → 8,2 e 7,9 %) senza toccare i 386 pezzi sani. Con le due prove rimesse nelle medie, l'errore del cinese a 10 dB è 8,6 / 9,0 / 8,9 % e a 5 dB 8,8 / 8,8 / 9,1 % (soglia
fissa / taglio nuovo / limite), invece di 11,2 / 9,0 / 8,9 e 8,8 / 8,8 / 11,7 %. Il tempo cresce solo dove la rete scatta: una trascrizione in più per
quel pezzo (circa 19 s di CPU per un pezzo da 25 s), cioè +0,4 % sulle 90 prove.

_Che cosa non fa._ Non vede un pezzo sbagliato ma pieno di testo, né uno con meno di 4 s di parlato (una frase corta persa non si riconosce), né il difetto sotto un rumore che
porta il parlato contato sotto i 4 s. Sta in `decodifica_a_pezzi` e vale per ogni motore, ma è misurata solo con Qwen3; sui pezzi di Parakeet (1338 pezzi di italiano) non scatterebbe mai. Non è provata con un microfono vero. **Non prese:** dare la lingua al
modello (`language`) risolve i due casi ma cambia ogni trascrizione ed è una scelta di prodotto (non misurata sulle altre trascrizioni); ritrascrivere con l'inizio spostato
perderebbe parlato nei pezzi che cominciano già con la voce, mentre le due metà non perdono nulla (ragionamento, non misura).

**Computer debole.** Sotto la soglia della prova statica (CPU senza AVX2 o NEON, meno di 4 core, o meno RAM di quella che il
modello chiede: 2 GB per Parakeet e per i Whisper, **4 GB per Qwen3-ASR**, `QWEN3_RAM_MINIMA_GB`) le Impostazioni lo dicono sotto
«Scarica» («Questo computer è al limite: la dettatura può andare lenta. Per ascoltare le risposte puoi usare la voce di
sistema.») e il pacchetto si scarica lo stesso: la dettatura non ha una via di sistema su Linux, e togliere la funzione toglierebbe
un aiuto a chi non può digitare. **Perché 4 GB per Qwen3:** a pezzi il picco del processo va da 1,8 GB (una frase) a 2,4-2,9 GB
(dettature da 40 a 130 s; era 5,6-6,8 GB per 124-130 s in un colpo solo, e la soglia era 8 GB); 2,9 GB più ~1 GB per l'app e il sistema
fanno 4 GB. Parakeet a pezzi sta a 1,2-1,4 GB: la sua soglia di 2 GB resta. Le due qualità «Base» e «Accurata» di prima non ci sono più:
Parakeet è insieme il più preciso e il più veloce dei due Whisper.

**Scaricamento vero** (08/12/2026, `collaudo_dal_vivo` senza modelli già estratti, in una cartella di prova nuova): col nostro scaricatore
Parakeet (487211443 byte) arriva in 256 s e Qwen3-ASR (878702423 byte) in 323 s su questa connessione; peso e sha256 combaciano con il
manifest, gli archivi si estraggono (641 MB e ~954 MB sul disco, 1,6 GB in tutto), la sentinella e gli altri file ci sono, e i due modelli
trascrivono (Parakeet in italiano 4,3 % di errore, Qwen3 in cinese 0 %, su una frase). I nomi dentro gli archivi sono quelli del manifest.

**I Whisper di prima.** Non si offrono più. Chi li ha installati detta ancora con loro finché il modello della lingua non c'è; quando lo
scaricamento del modello nuovo (Parakeet o Qwen3-ASR) è finito e verificato, **si tolgono da soli** (`dopo_lo_scaricamento` in `models.rs`),
così non restano 360-460 MB inutili; uno scaricamento che non riesce non li tocca. «Elimina» toglie solo il pacchetto in uso (il modello
della lingua dell'app e la voce).

### Lettura (TTS)

| Ruolo                       | Motore                                                                 | Note                                                                                                                                                                |
| --------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fetta 0 (zero-download)** | **TTS di sistema** (crate `tts`: speech-dispatcher / AVSpeech / WinRT) | 0 MB · tutte le piattaforme                                                                                                                                         |
| **Default neurale**         | **Supertonic-3** (OpenRAIL-M, pesi scaricati dall'utente)              | ~129 MB · CPU 2-3× più veloce di Kokoro · 44.1 kHz · **scelto (test d'ascolto EQUO 2026-07-06)** · lingua per-sintesi (`extra["lang"]`) · riserva nota: Kokoro v1.0 |
| Avanzato (opt-in)           | Chatterbox ML / Voxtral TTS                                            | GPU; qualità premium                                                                                                                                                |

Scartati: Vosk (~40% WER IT), faster-whisper (dominato in Rust), Moonshine/Kyutai (niente
italiano).

## 4. Consegna, licenza e aggiornamento dei modelli

**Integrata, non un plug-in.** La funzione voce vive **dentro l'app open source**, gratis
(accessibilità = mai a pagamento): non è un add-on da comprare o installare, e **non passa
dal marketplace**. L'unica cosa che si scarica sono i **pesi del
modello** (Whisper/Kokoro), quando l'utente attiva la funzione, nel tier scelto dal mini-test
(§5). Basta un piccolo **«gestore modelli» integrato** (scarica · verifica · aggiorna ·
cancella).

**Licenza (verificata 2026-07-05; modelli di dettatura 2026-12-08):**

- **Modelli INCORPORATI nell'installer** → licenza **permissiva obbligatoria** (MIT/Apache):
  li distribuiamo noi. OK: whisper.cpp (MIT), Piper/Kokoro (MIT/Apache).
- **Modelli di dettatura (08/12/2026)**: **Parakeet TDT 0.6B v3 è di NVIDIA, CC-BY-4.0** (si può usare anche a fini commerciali,
  chiede l'attribuzione: _«Parakeet TDT 0.6B v3 © NVIDIA, CC BY 4.0; conversione ONNX int8 di k2-fsa/sherpa-onnx»_);
  **Qwen3-ASR 0.6B è Apache-2.0** (Qwen, conversione ONNX int8 di k2-fsa/sherpa-onnx); i Whisper di prima sono MIT. I pesi non
  stanno nell'installer e non li ospitiamo: li scarica l'utente dalle release di `k2-fsa/sherpa-onnx` su GitHub (stesso schema di
  Supertonic), con sha256 e peso del manifest (`models.rs`); l'attribuzione di NVIDIA è qui e nel commento del manifest.
- **Modelli SCARICATI dall'utente** → **anche non-commerciali (CC BY-NC) vanno bene**:
  è l'**utente** a scaricarli dalla **fonte originale** (Hugging Face / Mistral) sulla sua
  macchina; noi spediamo solo il codice d'integrazione e **non siamo parte della licenza**
  (base: server-test _Perfect 10_, _Great Minds v. FedEx_, e il pattern universale di
  LM Studio / Ollama / Jan). **Vincolo di design**: mai mirror/bundle dei pesi NC · download
  **dalla fonte originale** (token Hugging Face dell'utente per i modelli _gated_) · licenza
  mostrata al momento del download · downloader **neutro** (niente marketing/bundle che
  spinga all'uso commerciale). Parola finale a un legale; rischio pratico basso.

**Aggiornamento dei modelli:**

- **Manifest nostro** (metadati: versione consigliata + checksum + link alla fonte originale;
  **non** i pesi → resta license-safe). L'app confronta la versione locale con il manifest e,
  se ce n'è una nuova, scarica **dalla fonte originale**, **verifica il checksum**, sostituisce
  e cancella la vecchia.
- **Curati, non «sempre l'ultimissima»**: nel manifest solo le versioni che **abbiamo
  testato** — per una funzione a11y su cui si conta ogni giorno, un aggiornamento che rompe
  (voci rinominate, formato/sample-rate cambiati) è peggio di uno mancato. Bleeding-edge come
  opzione.
- **Canale separato** dall'auto-updater dell'app (che aggiorna il **codice**): stesso schema di
  `reasonance-build`, ma modello e codice si aggiornano indipendentemente.
- **Consenso e banda**: niente download a sorpresa da centinaia di MB — avviso + peso mostrato;
  automatico solo se l'utente lo sceglie.

## 5. Requisiti minimi + tier + mini-test hardware

Colma un buco: `REQUIREMENTS.md` non ha mai specificato i requisiti minimi.

**Requisito minimo (fetta base — dettatura + lettura di default):** CPU moderna 2–4 core
(x86-64 con AVX2/F16C, o ARM64 con NEON) · **~2 GB di RAM liberi** · **nessuna GPU** ·
~600 MB su disco per il pacchetto (Parakeet 465 MB + voce 123 MB, scaricati on-demand; 08/12/2026: erano ~300 MB con Whisper
small) + un modellino incorporato su Linux. Per le lingue di Qwen3-ASR servono 4 GB di RAM (§3).

| Tier         | Dettatura            | Lettura                  | Disco   | RAM    | Hardware            | Consegna                          |
| ------------ | -------------------- | ------------------------ | ------- | ------ | ------------------- | --------------------------------- |
| **Sistema**  | OS (mac/Win)         | TTS di sistema           | 0       | ~0     | qualsiasi           | incorporato (codice)              |
| **Base**     | Parakeet (Qwen3-ASR) | Supertonic               | ~600 MB | ~2 GB  | CPU 2–4 core        | download on-demand                |
| **Avanzato** | Voxtral / Parakeet-L | Chatterbox / Voxtral-TTS | 1–3 GB  | 4–8 GB | GPU / Apple Silicon | download opt-in, dietro mini-test |

**Mini-test hardware** (prima di un download pesante):

- **Statico**: feature CPU (AVX2/NEON), numero core, RAM (`sysinfo`) contro la soglia del
  modello.
- **Dinamico** _(non costruito; senza il modello tiny, che non si offre più, da ripensare)_: trascrive una clip di ~5 s col modello **tiny**, misura l'**RTF**
  (tempo di elaborazione ÷ durata audio); se la macchina non regge, **annulla** il download
  del modello grande e resta sul tier base. CPU-only, niente probing GPU.
- **REASONANCE legge la macchina e consiglia** il tier; l'utente decide.

## 6. Interazione di dettatura

**Cornice: nasce per l'accessibilità**, non per comodità — per chi **non può digitare** e per
chi **non può vedere**. Non dev'essere macchinosa, e **l'utente sceglie l'interfaccia** (in
impostazioni; eventualmente chiesta alla prima attivazione). Due modalità:

- **Trascrizione** — parli, il testo compare nel composer, **rileggi** (se vuoi/puoi) e
  **invii tu**. Per chi vede o mescola voce e tastiera; l'errore STT non parte non rivisto.
- **Conversazione (tipo messaggio vocale)** — parli, e a fine parlato **parte da solo**, senza
  dover guardare il testo: la sensazione è mandare un vocale e ricevere una risposta parlata.
  Per chi non vede o non usa le mani. _(La trascrizione avviene comunque dietro le quinte — al
  modello serve il testo — ma l'utente non deve vederla.)_

Meccaniche condivise: **attivazione** toggle (click avvia/ferma) o push-to-talk;
**fine-parlato** per silenzio (relativo al fondo di quella registrazione, non a un volume fisso: §3; essenziale in Conversazione) o stop manuale; **correzione**
rivedendo nel composer (Trascrizione) o con un comando «annulla».

## 7. Interazione di lettura (TTS)

- **Conferma immediata ad ogni invio**: appena l'utente manda, un segnale **subito** — earcon
  (#81) e/o una **frase breve parlata** («ricevuto, elaboro…») — per far capire, soprattutto
  senza guardare, che il comando è stato preso e la risposta sta arrivando (riempie l'attesa
  prima che parta lo streaming). Corta e **variata** per non annoiare; si aggancia agli earcon
  #81 e allo stato testuale #82 già esistenti.
- **Cosa legge**: la risposta dell'assistente, testo **pulito** (riusa la linearizzazione di
  #82, niente marcatori). Non legge diff/grezzi di default.
- **Controlli**: play / pausa / stop, salta-frase; evidenziazione della frase in lettura
  (opzionale).
- **Impostazioni**: voce, velocità, on/off dell'auto-lettura a fine risposta.

## 8. Controllo vocale / pilotabilità

- **Igiene a11y (probabilmente già rispettata, da verificare)**: ogni controllo ha un **nome
  accessibile che contiene il testo visibile** (WCAG 2.5.3), ruoli corretti, tastiera,
  ordine focus. Si testa gratis con **Windows Voice Access** e **macOS Voice Control**
  (un controllo che richiede «show numbers» è un difetto).
- **Lavoro nuovo reale**: (a) **audit dei pulsanti solo-icona** (devono avere un nome
  pronunciabile); (b) su **Linux/Wayland** i tool di terze parti non funzionano (Talon è
  solo-X11) → una **grammatica di comandi STT in-app** («apri impostazioni», «invia»,
  «nuova chat») col nostro motore è l'unica via.

## 9. Linux (piattaforma primaria dell'utente) — la verità

- **Nessun STT di sistema su Linux** → serve un **modellino whisper incorporato** (tiny/base,
  MIT) come pavimento, anche per il "fallback". Su mac/Windows c'è l'STT nativo dell'OS.
  _(Mai costruito: dal 08/12/2026 il ripiego sono i Whisper già installati da chi li aveva, §3.)_
- **Nessun controllo vocale di terze parti** su Wayland → la **grammatica STT in-app** (§8)
  è l'unica leva.

## 10. Ordine di consegna (fette) — ✅ TUTTE COSTRUITE (2026-07-05)

- ✅ **Fetta 0 — lettura via TTS di sistema** (PR #165): zero download, fallback permanente.
- ✅ **Fetta 1 — dettatura Whisper** (PR #166–#170; dal 08/12/2026 Parakeet e Qwen3-ASR, §3): mini-test hardware, gestore modelli con
  download verificato, motore sherpa-onnx collaudato live, microfono cpal, bottone nel
  composer con feedback visibile, sezione Impostazioni, e2e sull'app reale.
- ✅ **Fetta 2 — lettura neurale Kokoro** (PR #171): archivio 147 MB estratto e verificato,
  voce italiana `if_sara` (sid 35), collaudo round-trip voce→testo; fallback automatico alla
  voce di sistema.
- ✅ **Fetta 3 — pilotabilità** (PR #173): comandi vocali («invia», «annulla», «cancella
  tutto») + audit WCAG 2.5.3 codificato in test.
- ✅ **Modalità «Conversazione»** (PR #172): VAD sul silenzio (1.8 s), auto-invio, conferma
  immediata parlata (§7), risposta letta.

**Restano da collaudare dal vivo** (serve il microfono dell'utente): dettatura reale, taratura
soglie VAD, qualità percepita di Kokoro nell'app. **Rifiniture future**: scelta voce
(`im_nicola`, altre), velocità di lettura, tier avanzati opt-in (Voxtral/Chatterbox),
manifest remoto per gli aggiornamenti dei modelli.

## 11. Decisioni prese

1. **Voce italiana** — ✅ **Kokoro** (test d'ascolto 2026-07-05; un modello per tutte le
   lingue). Voce IT = `if_sara`, validata col round-trip.
2. **Interazione di dettatura** — ✅ **due modalità a scelta** (Trascrizione / Conversazione,
   §6) + conferma immediata (§7). Soglie VAD iniziali: parlato RMS>0.015, silenzio 1.8 s
   (da tarare al collaudo).
3. **Runtime** — ✅ **sherpa-onnx per entrambi** (dettatura + lettura): una sola integrazione,
   validata dai collaudi live.
4. **Modello di dettatura** — ✅ 08/12/2026 (il proprietario, dopo le misure del §3): **Parakeet TDT 0.6B v3 int8 per le 25
   lingue europee, Qwen3-ASR 0.6B int8 per tutte le altre**, scelti dalla lingua dell'app; si scarica solo il modello che serve.
   Niente più Whisper tiny e small come scelta («Base» e «Accurata» non esistono più: il pacchetto voce è uno solo, il modello di
   dettatura della lingua più Supertonic). Chi ha già un Whisper detta ancora con quello finché non scarica il modello nuovo; a
   scaricamento finito e verificato i Whisper si tolgono da soli, e «Elimina» toglie solo il pacchetto in uso. Licenze: Parakeet
   CC-BY-4.0 (NVIDIA), Qwen3-ASR Apache-2.0 (§4).
5. **Computer sotto soglia** — ✅ 08/12/2026 (scelta di Claude, da confermare): il pacchetto si scarica lo stesso, e una riga lo
   dice («la dettatura può andare lenta», «per ascoltare puoi usare la voce di sistema»). Qwen3-ASR vuole 4 GB di RAM (picco
   misurato 2,9 GB più ~1 GB per l'app e il sistema), Parakeet la soglia di sempre (2 GB).
6. **Dettatura a pezzi ai silenzi** — ✅ 08/12/2026 (il proprietario: «spezza l'audio ai silenzi in pezzi da 30 s o meno»): per tutti i
   modelli. Qwen3-ASR con 1024 posizioni e 600 token nuovi invece di 3072/1536 (§3). **Il silenzio è relativo al rumore** — ✅ 09/12/2026
   (RSNNC/reasonance#407, scelta di Claude, misurata): la pausa non è una soglia fissa di volume (con un rumore di fondo sopra la soglia si
   tagliava a 30 s esatti, a metà di una parola, e con un microfono debole «silenzio» era ovunque) ma il punto più quieto di quella registrazione,
   senza modelli né dipendenze (`taglio.rs`, §3); i VAD neurali di sherpa-onnx sono stati provati e scartati. **Il fine-parlato con altre voci attorno** — ✅ 09/12/2026
   (RSNNC/reasonance#407, scelta di Claude, misurata): oltre all'attesa di 1,8 s, una **via di scampo** chiude il turno dopo 4 s di fila a più di 8 dB sotto il
   livello della voce di chi detta (`fine_parlato.rs`; verifica con 7 rumori con voci: giusti da 63 a 84 % a 10 dB e da 70 a 96 % a 20 dB, pulito invariato, rumori senza voci uguali o meglio); il
   taglio della dettatura resta com'è; i VAD neurali sono stati riprovati e scartati di nuovo (sezione «Il brusio», §3).
