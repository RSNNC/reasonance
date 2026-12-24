# E2E sull'app Tauri reale (tauri-driver)

Questi test guidano il **binario nativo** dell'app (webview WebKitGTK su Linux / WebView2 su
Windows) tramite **WebDriver**, esercitando anche l'**IPC Rust** e la CLI `claude` reale — cosa
che gli e2e Playwright (`../e2e`, dev-server in Chromium col MockAdapter) **non** coprono.

Da arricchire feature-per-feature (invio messaggio con Claude reale, nuova chat, switch, resume…).

## Prerequisiti (una volta)

- **Rust toolchain** (`cargo`).
- **tauri-driver**: `cargo install tauri-driver --locked`
- **WebKitWebDriver** (Linux): `sudo apt-get install -y webkit2gtk-driver`
  - (Windows: `msedgedriver` corrispondente alla WebView2 installata.)

## Lancio

```bash
# 1) builda il binario (embedda il frontend, niente dev-server):
pnpm -C apps/desktop build:debug        # = tauri build --debug --no-bundle

# 2) esegui gli e2e (serve un display; su Wayland passare l'env):
WAYLAND_DISPLAY=wayland-0 XDG_RUNTIME_DIR=/run/user/$(id -u) \
WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 \
  pnpm -C apps/desktop test:tauri
```

`wdio.conf.js` avvia/chiude `tauri-driver` automaticamente (porta 4444) e punta al binario in
`../src-tauri/target/debug/reasonance`.

## Note

- In CI serve un display virtuale (es. `xvfb-run`) + le dipendenze di sistema WebKitGTK.
- I test che inviano messaggi parlano con **Claude reale** (consumo/latency): tenerli mirati e
  separati dagli smoke test, oppure gated.

## I finti server si accendono con `finti.mjs` (#380)

`finto-modello.mjs` (porta 18767) e `finto-gemini.mjs` (18766) hanno una porta sola, scritta da `wdio.conf.js` nelle case di prova
delle CLI. Una prova che ne vuole uno scrive `const finto = await avviaFinto('modello', { corpi })` in `before` e
`finto?.ferma()` in `after` (`finti.mjs`), mai un `spawn` da sé: `avviaFinto` parte solo a porta libera, torna quando la porta
risponde, e se non parte dice perché; `ferma()` aspetta che esca e che la porta si liberi; e un finto il cui accenditore sparisce
(un giro interrotto, un `timeout`) se ne va da solo (`finto-vita.mjs`, `FINTO_PADRE`). `tools/finti.test.mjs` prova tutto questo
senza l'app, ed è rossa se una prova torna ad accendere un finto da sola.

## La giornata tipo (#426): l'app usata come la usa una persona

`specs/giornata-tipo.e2e.js`, gruppo «la giornata tipo» di `senza-account.mjs` (dentro `pnpm collauda`; da sola:
`tools/collauda-senza-schermo.sh node apps/desktop/e2e-tauri/senza-account.mjs --solo giornata-tipo`). Deciso dal proprietario il
17/12/2026, dopo #423 e #425 trovati da lui sulla 2.2.0 e mai dalle prove (regola 9 di CLAUDE.md).

- **Avvio come da un terminale**: un lanciatore fa `cd <progetto>` ed `exec` del binario con «.» (`REASONANCE_E2E_BINARIO`); la
  cartella di lavoro dell'app è il progetto. Il driver delle prove resta fuori dal progetto: ascolta su loopback, e la ricerca dei
  server lo prenderebbe per il sito.
- **Progetto vero**: una copia fresca di `progetti/sito-statico/` (vedi `progetti/README.md`), nessun file di prova dentro.
- **CLI vera**: Claude Code col finto modello; `PROVA-SITO <porta>` le fa accendere `python3 -m http.server <porta>` in sottofondo e
  rispondere col link `http://localhost:<porta>/`, come un agente vero.
- **Gesti sbagliati e uso lungo**: doppio clic su Invia, il link cliccato mentre si guarda la cartella, l'app chiusa e riaperta.
- **Si guarda ciò che vede la persona**: il testo dentro l'anteprima, una foto per passo in `screenshot-app-test/giornata-tipo/`.

**Ogni difetto che una persona trova da sola diventa un passo qui, prima di correggerlo.** Il primo giro, sulla 2.2.0, ha trovato
anche #431 (aperta con `reasonance .`, il primo invio chiedeva una cartella nuova).

La seconda strada, **dal menu** (`specs/giornata-tipo-dal-menu.e2e.js`, `--solo giornata-tipo-dal-menu`): l'app parte nella casa della
persona senza argomenti, il progetto nasce dalla prima domanda («Come chiamo la cartella?», doppio clic su «Crea e comincia»), il sito
acceso dall'agente nella cartella nuova, la finestra stretta a 800×600 a metà lavoro, la riapertura che riporta la chat e la tessera del
progetto nella casa. Il finto modello salta i messaggi `system` che Claude Code mette in coda alla prima richiesta di una sessione.

**I gesti sbagliati** (`specs/giornata-tipo-gesti.e2e.js`, `--solo giornata-tipo-gesti`, stesso avvio dal terminale): scrivere la domanda
dopo e premere Invio mentre l'AI lavora (frase-spia `PROVA-LENTO <secondi>` del finto modello), chiudere l'app a metà di un lavoro e
riaprirla, il sito dell'agente spento e un suo link cliccato, `reasonance .` lanciata due volte, la cartella del progetto spostata con
l'app aperta. Il primo giro (18/12/2026) ha trovato la domanda lasciata senza una parola dopo la chiusura e la cartella spostata detta
con «os error 2».

**Un progetto npm** (`specs/giornata-tipo-progetto-npm.e2e.js`, `--solo giornata-tipo-progetto-npm`, progetto `progetti/bottega-npm`):
la prima domanda, «Avvia il progetto» col doppio clic (un server solo), la chiusura con la × della barra (non la sessione delle prove,
che uccide il processo) dopo la quale nessun processo nato dall'app resta acceso, e la riapertura che propone di nuovo di avviarlo. Il
primo giro ha trovato il server del progetto che restava acceso a app chiusa, contro la promessa del pannello.

**Una cartella vuota** (`specs/giornata-tipo-cartella-vuota.e2e.js`, `--solo giornata-tipo-cartella-vuota`, `mkdir orto && cd orto &&
reasonance .`): la prima domanda lavora lì, «La pagina» e «La cartella» dicono che non c'è ancora niente senza un errore, e la pagina
che l'agente scrive (frase-spia `PROVA-PAGINA`: un `index.html` scritto con un comando, nessun server) compare da sola, come promette il
pannello. Il primo giro ha trovato che non compariva: l'app guardava solo gli indirizzi annunciati.

## Prove a richiesta, senza account (finti server)

**Tutte insieme:** `node apps/desktop/e2e-tauri/senza-account.mjs` (lo fa anche `pnpm collauda`, passo «coi finti server»):
ogni gruppo con la sua casa di prova e i suoi finti, il lettore di schermo compreso; una prova saltata è rossa, a meno che
il titolo non nomini la issue della funzione che manca, o la prova non dica che manca una CLI (qui sotto). Una prova sola, o poche, con la casa e i finti
del giro intero: `tools/collauda-senza-schermo.sh node apps/desktop/e2e-tauri/senza-account.mjs --solo accesso-perso,collega` (i nomi sono i file di `specs/` e `atspi`,
`notifiche`, `dialoghi`): serve a dire se un rosso è stabile, rilanciandolo nelle condizioni in cui cade. Restano fuori Codex in `modelli-cli` (`REASONANCE_E2E_CODEX=1`)
e le prove che mandano richieste a Claude vero, `pilot-vision`, `cambio-modello`, `cli-lasciate` e `guard`
(`REASONANCE_E2E_AGENT=1`): usano un account vero, e si lanciano solo al passo 6 del porting (D21). Il giro da utente
sull'app vera è `specs/giro-utente.e2e.js`.

**Una CLI che manca non è un rosso né un salto muto** (#405). `agy`, `qwen` e `opencode` non stanno nell'immagine del contenitore: `tools/cli-per-le-prove.sh` le rimette in
`~/.local/bin`, senza `sudo` e senza account. Una prova che ne vuole una passa da `itConCli(programma, titolo, corpo)` o da `saltaPerCli(this, programma, titolo, perché)`
(`aiuti.js`): se il programma non è sul `PATH` scrive `SALTATA (CLI non installata: <programma>): <titolo>` e si salta; `senza-account.mjs` la legge (`saltate.mjs`), la elenca
(«↷ saltata: CLI non installata») e in fondo dice quali CLI mancano, senza far rosso il gruppo. Un `it.skip`, un `this.skip()` o un `return` per una CLI che manca, senza dirlo,
è un difetto della prova (`tools/senza-account.test.mjs` lo cerca); una CLI che c'è e non risponde resta un rosso. **Opencode serve a più di sé stessa**: in una casa vuota è l'unica
AI pronta (ha i suoi modelli gratuiti), e il cancello d'avvio si apre solo quando un'AI è pronta: senza, `accesso-perso` non raggiunge la chat (`serveUnAiPronta`).

**Un solo giro alla volta** (#405): `senza-account.mjs` prende un turno per computer (`turno.mjs`, `flock` su `/tmp/reasonance-app-vera.lock`; `REASONANCE_APP_VERA_LOCK` per un altro file). Il
secondo giro lo dice, aspetta e riparte da capo. Due giri insieme si pestano (il login di Codex sulla porta 1455: un secondo `codex login` annulla il primo; i finti su 18766 e 18767), e il rosso
che ne viene cambia da una volta all'altra.

**Un clic su un pulsante appena comparso, in una pagina che scivola, si dà con `clicca(el)`** (`aiuti.js`, #405): aspetta che il pulsante stia fermo (nessuna animazione con una fine in corso,
posizione e misura uguali per quattro fotogrammi) e poi preme. Con un clic secco, WebDriver calcola il punto e spedisce il clic: se nel mezzo la pagina si è mossa il clic cade accanto («element click
intercepted») o su un pezzo che non fa niente, e la prova cade senza errori del prodotto. `collega.e2e.js` lo usa per ogni clic; una prova nuova che apre una finestra con passi che scivolano fa lo stesso.

Girano solo se le si chiede, in una casa di prova (`REASONANCE_E2E_HOME`): le CLI parlano con un finto server, con chiavi
finte, e gli abbonamenti veri di chi lancia non si toccano.

- `REASONANCE_E2E_ANTIGRAVITY=1 … --spec e2e-tauri/specs/antigravity.e2e.js`: Antigravity col finto Gemini
  (`finto-gemini.mjs`), una chat con strumenti e la ripresa (#359).
- `REASONANCE_E2E_ISTRUZIONI=1 … --spec e2e-tauri/specs/istruzioni.e2e.js`: le istruzioni di Reasonance e gli
  strumenti dell'anteprima arrivano al modello da ogni CLI (#261, #262), e Qwen e Antigravity li usano davvero (la
  frase-spia `PROVA-STRUMENTO` fa chiamare `browser_snapshot` al finto modello). Claude, Codex, Qwen e opencode parlano con `finto-modello.mjs`, che registra le richieste
  (`FINTO_CORPI`); la prova legge che cosa c'è nel posto di sistema di ciascuna, gli strumenti dell'anteprima e le
  istruzioni del server MCP. Antigravity col finto Gemini, che con `FINTO_CORPI` registra anche lui.
  Dove ciascuna CLI mette gli strumenti nella sua richiesta sta in `strumenti-offerti.mjs`, provato da solo con le richieste vere
  (`tools/strumenti-offerti.test.mjs`): se dopo un aggiornamento di una CLI la prova dice «gli strumenti non sono offerti», prima si
  guarda la richiesta registrata (`FINTO_CORPI`) e la chiamata `PROVA-STRUMENTO`, e solo dopo si decide se è il prodotto o il
  controllo (28/11/2026: agy 1.5.18 ha spostato `call_mcp_tool` dal testo del prompt agli strumenti dichiarati, e il controllo
  diceva «manca» con lo strumento che funzionava).
- `REASONANCE_E2E_ISTRUZIONI=1 … --spec e2e-tauri/specs/codex-app-server.e2e.js` (#421): Codex col processo della chat (`codex app-server`) e il
  finto modello. Due messaggi nella stessa chat vanno a **un solo** processo (`processiAppServer()` di `aiuti.js` li conta, per la casa di prova),
  «Ferma» a metà ferma il turno e il processo resta, chiusa l'app con la × il processo si spegne, riaperta la chat continua nello stesso thread, e
  cambiando chat si spegne. Il ripiego su `exec` (un `codex` finto alla 0.150.0, primo nel PATH, che passa il resto al Codex vero) è
  `codex-ripiego.e2e.js`, gruppo suo in `senza-account.mjs`. Le trascrizioni vere su cui girano le prove della traduzione (Rust e TS) le registra
  `node apps/desktop/e2e-tauri/strumenti/registra-codex-app-server.mjs` (in `packages/transport-contract/tests/fixtures/codex-app-server/`): a
  ogni versione nuova di Codex si rilancia e si guarda il `git diff`. Il finto modello ha per Codex anche `PROVA-LENTO`, `PROVA-STRUMENTO` (lo
  strumento MCP, che Codex 0.179 offre dentro uno spazio di nomi) e `PROVA-CERCA` (la ricerca sul web).
- `REASONANCE_E2E_AGENT=1 REASONANCE_E2E_AI=Antigravity … --spec e2e-tauri/specs/pilot-vision.e2e.js` (anche `Qwen`, `Codex`, `opencode`): la
  stessa prova «l'AI legge una parola scritta solo nella pagina in anteprima» con quell'AI, **con l'account vero** di chi lancia (niente
  `REASONANCE_E2E_HOME`, niente finti): due messaggi spesi. Senza `REASONANCE_E2E_AI` è la Claude di serie, come prima.
- **Gli aggiornamenti nelle prove**: `wdio.conf.js` dà all'app un manifest finto (`REASONANCE_AGGIORNAMENTI_MANIFEST`, versione 0.0.0), che
  vale solo nelle build di sviluppo; una build di sviluppo comunque non si sostituisce mai. Senza, appena esce una versione più nuova del
  binario in prova, l'app la scarica e si sostituisce con lei (18/12/2026: dopo la 2.2.2 le prove giravano sulla versione pubblicata).
- `REASONANCE_E2E_COLLEGA=1 BROWSER=/bin/true … collega.e2e.js accesso-perso.e2e.js`: collegare le CLI e l'accesso perso
  (#200).
- `REASONANCE_E2E_COLLEGA=1 BROWSER=/bin/true … account.e2e.js` (#373): gli account della stessa AI con Claude e Codex veri senza accesso (casa di prova vuota):
  due account di Claude, due cartelle 0700, la CLI vera che scrive solo nella cartella del suo account, il login di un account che dà il link vero, i comandi
  che rifiutano un percorso o un account che non c'è. Gli account di prova stanno in `REASONANCE_PROFILI_DIR` (wdio.conf.js ne dà una sua a ogni giro): gli account
  veri non si toccano. Con **account veri** (spende un messaggio cortissimo per account) c'è `account-veri.e2e.js`, a richiesta
  (`REASONANCE_E2E_ACCOUNT_VERI=1`, comando in HANDOFF).

- `REASONANCE_E2E_ISTRUZIONI=1 REASONANCE_E2E_ABBONAMENTO=1 FINTO_LIMITI=<file> … --spec e2e-tauri/specs/quanto-resta.e2e.js` (#354): quanto resta
  dell'abbonamento. Claude vera con un **abbonamento finto** (un `.credentials.json` di claude.ai con un token inventato nella casa di prova, e nessuna
  chiave: solo chi ha il login di claude.ai riceve il `rate_limit_event`) e Codex vero, col finto modello che manda i limiti nelle intestazioni di ogni
  risposta (`anthropic-ratelimit-unified-*`, `x-codex-*`), letti da `FINTO_LIMITI` a ogni richiesta: la prova riscrive il file fra un messaggio e l'altro.
  Si guarda il menu prima e dopo la prima risposta, le due finestre, l'avviso nella chat, la riga «ferma fino alle …», la memoria dopo il riavvio della
  pagina, e Codex con i crediti. La lettura di Codex prima di scrivere (`cli_limiti`) vuole il login ChatGPT che il finto non ha (con la chiave la CLI
  risponde «authentication required»): qui si controlla che non dica niente e non rompa niente, il lato Rust lo prova `cargo test limiti_codex`. Il costo con
  la chiave (`usage.cost` di OpenRouter, `{"chat": {"cost": 0.12}}` nello stesso file) sta in `chiave-api.e2e.js`.
- `REASONANCE_E2E_ISTRUZIONI=1 … --spec e2e-tauri/specs/domande.e2e.js`: la domanda dell'agente (#356) con le CLI vere sul
  finto modello (`finto-modello.mjs`: `PROVA-DOMANDA`, `PROVA-DOMANDA-STRUMENTO`, `PROVA-DOMANDA-FORZATA`): la chat dice
  «<AI> ti chiede: …», senza una risposta non parte nessuna richiesta nuova, la risposta arriva com'è; Claude non ha lo
  strumento delle domande e, se il modello lo chiama lo stesso, l'app lo ferma lì; Codex è il canarino. Dentro
  `notifiche-vere.sh` (`REASONANCE_E2E_SPECS="domande"`) c'è anche la notifica vera, «… ti chiede una cosa».

## Le notifiche del sistema vere (#355)

`apps/desktop/e2e-tauri/notifiche-vere.sh`: l'app vera con un demone di notifiche vero (**dunst**) su un bus D-Bus privato e un
display virtuale (`xvfb-run`), mai lo schermo né il bus di chi lancia. Una finestra di ImageMagick fa da «altro programma» e
prende il fuoco quando Reasonance deve stare dietro. Prova: niente se la finestra è davanti; le parole giuste e ripulite
dietro; il limite di frequenza; «non disturbare» del demone; il clic (finestra davanti e chat aperta); un turno vero di
Claude col finto modello. Servono `dunst`, `xdotool`, `imagemagick`, `xvfb`, `dbus` e il binario di debug; dove ne manca uno
esce con 3 e lo dice. Nel contenitore di sviluppo senza i pacchetti di sistema: `REASONANCE_WEBKIT_UTENTE=<radice>` (vedi in
cima allo script). Le foto vanno in `screenshot-app-test/notifiche/`. Lo stesso ambiente (display virtuale, bus, demone, casa di
prova, identità vera) serve per altre prove dell'app vera: `REASONANCE_E2E_SPECS="titlebar smoke archivio"`, e con
`REASONANCE_E2E_APP=<altro worktree>/apps/desktop` si provano le stesse prove sul binario di un'altra copia (il confronto con `main`).

## Il selettore di cartelle, il pacchetto voce e l'annullamento del suo scaricamento (#349, #352, #389)

`REASONANCE_E2E_SPECS="selettore-cartella scaricamento-voce voice" apps/desktop/e2e-tauri/anteprime-vere.sh` (lo lancia anche `senza-account.mjs`):
`selettore-cartella` apre davvero il selettore del sistema (una finestra GTK «Select Folder», trovata con `xdotool`) e lo annulla con Esc;
`scaricamento-voce` scarica per davvero i primi byte di Parakeet dalla fonte originale (le release di sherpa-onnx su GitHub) e poi annulla,
mai l'archivio intero (serve la rete e una casa di prova, `REASONANCE_E2E_HOME`, come la dà `anteprime-vere.sh`: senza, quel caso si salta e lo dice;
nella casa vera di chi lancia il modello può esserci già, e lo scaricamento tornerebbe subito); `voice` (#352) prova il pacchetto voce (uno solo: il modello
di dettatura della lingua più la voce di lettura) con i modelli «installati per finta» nella casa di prova (`aiuti.js`, `installaModelloFinto`: file finti coi nomi
veri, mai nella casa vera), il microfono con un Whisper di prima e «Elimina» che toglie tutto. Due prove a richiesta, non nel giro: `voice-neural` (la voce
naturale vera, 129 MB dalla fonte originale, con un'uscita audio nulla: `ALSA_CONFIG_PATH`) e `voce-dettatura-vera`, che fa trascrivere a Parakeet un
parlato italiano e a Qwen3-ASR uno cinese dal comando vero `voice_transcribe_file`: vuole i modelli già estratti
(`REASONANCE_E2E_MODELLI_VOCE=<cartella con le due cartelle degli archivi di sherpa-onnx>`) e il parlato (`REASONANCE_E2E_PARLATO_VOCE=<cartella con it.wav,
it.txt, zh.wav, zh.txt>`), che si collegano nella casa di prova senza scaricare niente. Con `zh-vuoto.wav` e `zh-vuoto.txt` in più (un pezzo da 25 s che Qwen3-ASR da solo trascrive «提纲» e basta: `documenti/misure-voce-2026-12/qwen3-pezzo-vuoto-2026-12-09/audio/zh-vuoto-ufficio5.wav`) prova anche la rete che lo ritrascrive (`voice-spec.md` §3); senza quei due file quel caso si salta e lo dice. Nel contenitore di sviluppo senza i pacchetti di sistema, dentro lo spazio dei nomi senza root il vero `bwrap` non parte e GTK, al
primo dialogo, si ferma con un'asserzione («Loader process exited early»): `anteprime-vere.sh` mette lì un `bwrap` finto
(`bwrap-finto.sh`, che lancia il caricatore senza la chiusura). Su un computer normale non serve.

## La voce dal microfono, con un microfono virtuale (#385)

`apps/desktop/e2e-tauri/microfono-virtuale.sh` (lo lancia anche `senza-account.mjs`, passo `microfono`, quindi `pnpm collauda`): il percorso
vero della voce, **microfono → cattura dell'app (`mic.rs`, cpal) → taglio ai silenzi (`taglio.rs`) → modello (Parakeet) → testo nel campo**, e
il fine-parlato della Conversazione (`fine_parlato.rs`), sull'app vera. Prima la dettatura era provata solo con file dati al motore
(`voce-dettatura-vera`), e la cattura, il taglio e il fine-parlato non avevano mai sentito un microfono.

- **Il microfono**: un server audio **privato** (PipeWire + WirePlumber, `microfono-virtuale/audio-privato.sh`) con una sorgente virtuale
  predefinita che sente ciò che la prova le suona, e un'uscita nulla. L'app arriva lì dal dispositivo «default» di ALSA col plugin `pipewire`,
  come su un computer con PipeWire (cpal su Linux apre «default»). Il parlato sono frasi italiane vere di FLEURS (`frasi.json`; l'audio sta in
  `documenti/misure-voce-2026-12/audio`, nessun file nella repo), il rumore una ventola sintetica sempre accesa (`rumore.mjs`: un microfono
  vero non ha mai il silenzio digitale, e la regola del fine-parlato misura il silenzio come il livello più basso degli ultimi 10 s).
- **Il server audio del computer di chi lancia non si tocca**: né moduli caricati, né sorgente o uscita cambiate, né una registrazione dai
  suoi microfoni, né un suono sui suoi altoparlanti. Il server è un altro (`XDG_RUNTIME_DIR` suo, `PULSE_SERVER` senza server) e, in più, i
  socket del server del computer sono **nascosti** al processo (`microfono-virtuale/nascondi-audio.sh`: uno spazio dei nomi senza root che li
  copre; se non riesce a nasconderli la prova non parte). Provato da `tools/microfono-virtuale.test.mjs` con due server finti.
- **Che cosa prova** (`specs/voce-microfono-virtuale.e2e.js`): una stanza vuota → «Non ho sentito nulla», niente parole inventate; una frase
  in una stanza quieta → il testo nel campo; una dettatura di 61 s con la ventola accesa e una pausa lunga, **fatta perché un taglio fisso a 30 s
  cada dentro una frase** (si taglia nelle pause e tutte le frasi arrivano); la Conversazione che si chiude da sola e manda, con la ventola
  (sopra la soglia fissa di prima: è la prova che cade sul binario di prima di #407) e con una voce piano (RMS 0,012); e solo rumore, che non apre né chiude un turno. Ogni prova dice che il microfono
  virtuale è ascoltato dall'app (i collegamenti del server) e com'è aperto (frequenza, canali, formato).
- **Dove non gira**, esce con 3 e dice «non gira qui, perché manca …»: il server audio (pipewire, wireplumber, `pw-cat`, il plugin ALSA di
  PipeWire: senza `sudo` li rimette `tools/audio-senza-sudo.sh`), uno spazio dei nomi senza root, il modello Parakeet
  (`REASONANCE_E2E_MODELLI_VOCE`, di serie `documenti/misure-voce-2026-12/modelli`), il parlato di FLEURS (`REASONANCE_E2E_FLEURS`), il binario.
  Display virtuale e D-Bus suoi, mai lo schermo di chi lancia. Le foto vanno in `screenshot-app-test/microfono-virtuale/`.
- **Che cosa non prova**: un microfono fisico, la sua scheda, il suo volume, una stanza vera e una voce spontanea. Quello lo prova chi ha il
  computer: la voce da spuntare è in #385.

## Le anteprime dei documenti vere (#388)

`apps/desktop/e2e-tauri/anteprime-vere.sh`: come le notifiche, senza il demone: display virtuale (`xvfb-run`), D-Bus privato, casa di
prova, la Claude vera che parla col finto modello (nessun account), un `xdg-open` finto. Prova in WebKitGTK sotto la CSP dell'app:
pdf.js e il suo worker (creato dal bundle, nessuna violazione), la cornice isolata di Word (`sandbox=""`, CSP dentro, nessuno script),
xlsx a due schede, ods, il CSV della banca, un foglio che dichiara 17 miliardi di celle, un ods che ripete un miliardo di volte, e il
rifiuto dei file cattivi dal canale vero (`anteprima_pdf`, `anteprima_word`, `anteprima_foglio`). Dove manca un pezzo esce con 3.
Nel contenitore senza i pacchetti di sistema: `REASONANCE_WEBKIT_UTENTE=<radice>` come per le notifiche. Le foto vanno in
`screenshot-app-test/anteprime/`. Lo spec gira anche nel giro «senza account» (`senza-account.mjs`).

## Scrivere mentre l'AI lavora (#396): le CLI vere

`specs/mentre-lavora-vere.e2e.js` (non è nel giro intero: spende pochi messaggi brevi, Claude col modello più piccolo, e gira solo con `REASONANCE_E2E_ACCOUNT_VERI=1`). Con
gli account di Claude Code e di Codex di chi lo lancia, in una cartella con git aperta come `reasonance <cartella>`, a ogni AI si dà un compito lungo (cinque file, uno per
volta, ognuno con la sua chiamata) e a metà si scrive un messaggio che cambia il piano:

```bash
P=$(mktemp -d) && git -C "$P" init -q
tools/collauda-senza-schermo.sh env REASONANCE_E2E_ACCOUNT_VERI=1 REASONANCE_FOTO_VERE_DIR=<cartella> \
  REASONANCE_E2E_ARGOMENTI="[\"$P\"]" REASONANCE_E2E_PROGETTO=$P \
  XDG_DATA_HOME=$(mktemp -d) XDG_CACHE_HOME=$(mktemp -d) XDG_CONFIG_HOME=$(mktemp -d) \
  pnpm -C apps/desktop exec wdio run e2e-tauri/wdio.conf.js --spec e2e-tauri/specs/mentre-lavora-vere.e2e.js
```

Claude: il messaggio sta «in attesa», l'AI lo prende nello stesso turno e lo segue; un secondo messaggio ritirato non arriva; «Ferma» con un messaggio in attesa non fa
partire niente da solo e il testo torna nel campo; «Ferma e manda ora». Codex: il messaggio entra subito («letto subito») e lo segue; «Ferma» durante un comando e un messaggio
nuovo, e l'evento tardivo del comando non entra nel turno nuovo. Poi Claude: lasciando la chat con un messaggio in attesa (la CLI si ferma), tornando il messaggio è nel campo con la sua frase («Il messaggio in attesa è tornato nel campo.»). Il messaggio in attesa dura poco: la prova lo aspetta _dentro la pagina_ (`aspettaConto`) e scrive il testo in un
colpo; una richiesta WebDriver per volta lo perderebbe.

`strumenti/controlla-coda-claude.mjs` chiede alla Claude Code installata se ha ancora ciò che la chat legge e che la CLI marca `@internal` (le capacità di `system/init`,
`command_lifecycle`, `user_message_uuids`, `cancel_async_message`, `interrupt` con `cancel_queued`): `node apps/desktop/e2e-tauri/strumenti/controlla-coda-claude.mjs`,
uscita 0 (c'è tutto), 1 (manca qualcosa: la chat tiene la fila da sé) o 3 (non si può provare). Un messaggio cortissimo a Haiku.
