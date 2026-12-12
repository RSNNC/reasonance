# Accelerazione grafica e memoria — perché «accelerare» costa RAM

> Nato da [#235](https://github.com/RSNNC/reasonance-next/issues/235). Tutti i numeri sono misurati
> su hardware reale (ThinkPad Z13, Ryzen 6650U, **Radeon 680M integrata**, 16GB, Arch/KDE Wayland,
> WebKitGTK 2.52.5, build release), con `tools/misura-chi.sh` e `tools/misura-ram.sh`.

## Il malinteso, ed è legittimo

«Accelerazione **hardware**» e «più **RAM**» sembrano in contraddizione. Non lo sono, e la ragione sta
tutta in una parola che manca al nome:

> L'accelerazione non consuma RAM. Consuma **memoria della GPU**.
> Su una grafica **integrata**, la memoria della GPU **è** la RAM di sistema.

La Radeon 680M non ha memoria propria: quella che chiamiamo VRAM è RAM requisita ai 16GB della
macchina. Su un PC con una scheda video dedicata, tutta la memoria di cui parla questo documento
starebbe **nei chip della scheda** e non comparirebbe fra i processi: la stessa identica app
sembrerebbe consumare la metà. Non cambia quanto costa — cambia **dove viene contato**.

Questo va detto ogni volta che si confronta Reasonance con qualcos'altro: se il confronto non misura
anche la memoria grafica (e quasi nessun benchmark lo fa, perché `ps` e i task manager non la vedono),
**sta confrontando mele con arance**.

## Le due architetture: non è un'ottimizzazione, è un baratto

**Rendering software** (`WEBKIT_DISABLE_COMPOSITING_MODE=1`)
WebKit disegna l'intera pagina in **una sola immagine** in memoria condivisa e la consegna alla
finestra dicendo quali zone sono cambiate. _Una superficie, una copia._ Ogni animazione costringe la
CPU a ridisegnare.

**Rendering accelerato** (il default dalla 0.0.33)
La pagina viene spezzata in **strati**. Ogni elemento promosso — un pannello in vetro
(`backdrop-filter`), il grain (`mix-blend-mode`), un `position: fixed`, una `transform` — diventa una
**texture separata sulla GPU**. Ogni texture è divisa in **tessere** (512×512), e WebKit ne alloca
anche **oltre il bordo dello schermo** (il _cover rect_), per poter scorrere senza scatti. E ogni
superficie esiste in **più copie** — una mostrata, una in disegno, una in volo: la piscina di buffer di
WebKit ha capienza 4–8.

**Una superficie diventa decine di superfici, ciascuna in più copie.** Si guadagna che scorrere e
animare non ridisegna nulla (la GPU ricompone texture già pronte, la CPU resta libera, la batteria
dura). Si paga che quelle texture devono stare **tutte in memoria insieme**.

## I conti, e tornano

Lo schermo ha `devicePixelRatio = 2`: una finestra «800×600» è **1600×1200 pixel veri**, quindi
**un buffer a schermo intero = 7,3 MB**.

|                                   | memoria grafica | ÷ 7,3 MB      |
| --------------------------------- | --------------- | ------------- |
| finestra (processo principale)    | 87 MB           | **12 buffer** |
| WebProcess, pagina **invisibile** | 150 MB          | **20 buffer** |
| WebProcess, pagina **disegnata**  | 305 MB          | **42 buffer** |

Disegnare l'interfaccia costa **22 buffer** (42 − 20). L'interfaccia ha **7 strati compositi**
(contati: backdrop, grain, sidebar, titlebar, due `transform`, un `opacity`).

**22 ÷ 7 ≈ 3 buffer per strato** — esattamente il triplo buffering descritto dalla documentazione di
WebKit. _Il modello prevede la misura._

**Controprova**: la modalità tranquilla spegne 4 di quei 7 strati e restituisce **82 MB ≈ 11 buffer
≈ 4 strati × 3 copie**. Torna di nuovo.

I **20 buffer che restano a pagina invisibile** sono il prezzo di _tenere acceso il compositore_: il
contesto OpenGL (che gli sviluppatori di WebKit ammettono essere costoso), la piscina dei frame, le
tessere del layer radice. Non dipendono da cosa disegniamo: è il motore acceso al minimo.

## Non siamo un caso anomalo

Lo stesso baratto vale per **ogni** motore — è come funziona il compositing, non una stranezza di
WebKit o di Tauri:

| motore  | memoria GPU accesa | spenta |
| ------- | ------------------ | ------ |
| Chrome  | 246 MB             | 145 MB |
| Firefox | 167 MB             | 114 MB |

Noi paghiamo di più per due motivi **entrambi nostri, entrambi legittimi**: l'interfaccia ha molti
strati (il vetro e il grain sono belli e costano), e lo schermo è ad alta densità — a `dpr=2` **ogni
buffer costa quattro volte** quello di uno schermo normale.

## Le leve, e cosa valgono davvero

| leva                             | risparmio                              | dove                         |
| -------------------------------- | -------------------------------------- | ---------------------------- |
| **Accelerazione grafica** spenta | **~390 MB** (tutta la memoria grafica) | Impostazioni → Aspetto       |
| **Modalità tranquilla** accesa   | **~82 MB**                             | Impostazioni → Accessibilità |

A riposo, sull'hardware reale: **~800 MB** con accelerazione, **~230 MB** senza.

⚠️ **Il risparmio è pieno solo dal prossimo avvio.** WebKit alloca i buffer al primo disegno e **non li
restituisce più**: accendere la modalità tranquilla a caldo cambia l'aspetto ma non ridà la memoria.
(È lo stesso motivo per cui una bisezione che spegneva il CSS _dopo_ il primo fotogramma misurava
sempre zero — vedi la storia in #235.)

## Cosa NON serve, e perché

Misurato, non supposto:

- **non** è un leak (la memoria è immobile per minuti);
- **non** è la webview di Tauri (una pagina vuota costa 6 MB: Tauri è innocente);
- **non** è il JavaScript né il CSS in sé (fuori da Tauri, la stessa pagina invisibile costa 14 MB);
- **non** c'è un'anteprima caricata di nascosto (zero iframe, zero canvas, zero webview nel DOM);
- **non** basta tagliare il vetro (vale 19 MB da solo — l'estetica non è il colpevole).

Il costo è **strutturale**: sta in _quanti strati compositi_ chiediamo e nel _prezzo fisso_ del
compositore. Le uniche due leve vere sono quelle in tabella.

## Il picco durante il ridimensionamento (#237)

Lo stesso modello spiega anche il picco: trascinando un angolo della finestra, la memoria grafica
passa da ~630 MB a **oltre 2 GB**, e rientra da sola appena si molla il mouse.

Il perché è diretto: ogni dimensione intermedia costringe WebKit a **riallocare l'intero set di
buffer**, e i set vecchi non vengono liberati subito. Per qualche istante coesistono **due o tre
generazioni** dello stesso set — e 2067 MB sono press'a poco **3× il valore a regime**. Il fatto che
rientri da solo dice che **non è un leak**: è un accumulo transitorio.

**Non è colpa nostra**, e lo abbiamo verificato invece di supporlo: nel codice non c'è **nessun
handler di resize** (zero `ResizeObserver`, zero listener, zero `WindowEvent::Resized`). Contava
accertarlo, perché la stessa segnalazione fatta a Tauri (#6754) si era rivelata un **bug
dell'applicazione**, che faceva lavoro pesante a ogni passo del trascinamento.

**E a monte non c'è cura**: `tauri#10102` è aperto e fermo a «needs triage», e **non esiste alcun
throttling del resize** in Tauri/wry/tao su Linux. Chromium risolve un problema analogo con una
tecnica che WebKitGTK non ha (superficie sovradimensionata + cambio di _viewport_ invece di
riallocazione).

**La contromisura possibile**, che discende dal modello: se ogni generazione è grande quanti sono gli
strati, allora **spegnere vetro e ombre mentre si trascina** (e riaccenderli appena si molla) rende
ogni generazione più piccola. Implementata dietro `REASONANCE_DIAG_LEGGERO=1`, si misura con
`tools/misura-resize.sh` (che confronta il picco con e senza, sullo stesso ciclo). **Non è in
produzione perché non è ancora stata misurata** — e in questa storia le patch non misurate hanno perso
otto a zero.

⚠️ Il picco **non si riproduce senza GPU**: senza DMA-BUF, WebKit usa una sola immagine in memoria
condivisa e non c'è alcun set di buffer da riallocare.

## Piste ancora aperte

- **Damage tracking** (WebKitGTK 2.48+, `PropagateDamagingInformation`): sperimentale e spento di
  default, promette **riuso dei buffer** e ridisegno delle sole zone cambiate. Se riducesse la piscina
  di buffer, sarebbe l'unico modo di abbassare il pavimento **senza rinunciare all'accelerazione**.
  Deciso: si aspetta che diventi stabile.
- **Il default dell'accelerazione**, che non abbiamo mai scelto — l'abbiamo ereditato. Oggi costa
  530 MB e regala fluidità: su una macchina da 16 GB è un affare, su una da 4 GB è un disastro. E le
  macchine da 4 GB sono **il pubblico per cui questo IDE esiste**. Sceglierlo in base alla RAM
  disponibile (poca RAM → parte leggera, l'utente può sempre riaccenderla) è la cosa che sposterebbe
  di più l'ago per gli utenti veri.
- **Ridurre gli strati** senza perdere l'aspetto: 7 strati sono pochi in assoluto, ma ognuno costa 3
  copie a schermo intero. Il grain, in particolare, è un elemento a tutto schermo con `mix-blend-mode`
  — la fusione richiede al compositore di tenersi anche ciò che sta sotto.
