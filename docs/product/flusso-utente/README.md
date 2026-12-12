# Il percorso della persona, dall'inizio alla fine (studio, 04/11/2026)

Issue #368. Il proprietario: «se non studiamo bene il flusso dell'utente contestualmente alla creazione del software
rischiamo di fare un casino vero». Si comincia dalla persona **non aziendale**; il server di casa e l'azienda (#348)
si costruiscono sopra.

Le fonti delle ricerche sono in [`ricerche.md`](ricerche.md). Che cosa c'è nel codice è stato controllato il
04/11/2026 sul ramo `design/da-capo`.

## La persona, nelle parole del proprietario

Sia alle prime armi sia esperta. Può avere il computer appena acceso, senza niente installato oltre al sistema, oppure
già una o più CLI e uno o più abbonamenti. Ha provato le CLI e le app dei fornitori e «gli manca sempre qualcosa»: in
Reasonance cerca tutto ciò che hanno le altre, le loro particolarità, e la risposta alle lamentele che lei e i suoi
amici scrivono in rete. Lavora su Windows, macOS e Linux, e su Android e iOS quando è in giro. (Testo integrale nella
#368, commento del 04/11/2026.)

Le lamentele le abbiamo già raccolte il 03/11/2026 in `docs/product/concorrenti/` (`problemi-chi-usa-gli-agenti.md`,
`problemi-chi-non-programma.md`): in testa «ha cancellato i miei file», «ho perso il lavoro», «non so che cosa sta
facendo».

## Il percorso che immagina il proprietario

1. Scarica Reasonance e la installa sul suo sistema, o sui suoi sistemi.
2. Al primo avvio Reasonance si presenta e racconta che cosa può fare, in modo interattivo (un tutorial mentre si va).
   Intanto, dietro, cerca le CLI già installate.
3. Nel tutorial chiede se creare un **ambiente chiuso e protetto** per tutto l'ambiente di lavoro, spiegando perché
   può essere importante, ma la scelta è della persona. Se dice sì, Reasonance lo crea da sola.
4. Chiede se ha un abbonamento e con chi, mostrando i fornitori per cui c'è una ricetta nello store degli add-on.
5. Scelto il fornitore: abbonamento o chiave API?
   - **abbonamento** → passa dalla CLI: «la installo?», e Reasonance fa tutto;
   - **chiave API** → la persona la incolla, Reasonance prova il collegamento e, se va, si comincia.
6. Il tutorial continua, mostrando che cosa si può fare ora che c'è un'AI collegata.
7. Dalle Impostazioni si aggiungono altre chiavi e altre CLI.

**Il giudizio, in breve.** L'ordine è giusto: la domanda sull'ambiente viene **prima** di installare e collegare le
CLI, ed è proprio questo che evita il casino (dove si installa e dove si fa l'accesso dipende da lì). Le cose da
decidere stanno dentro i passi 3, 4 e 5, e nel telefono.

## Passo per passo

### 1. Scaricare e installare Reasonance

- **Oggi.** Windows (NSIS), Linux (AppImage, deb, AUR), macOS da preparare; aggiornamento automatico a ogni
  versione (dal 12/12/2026; prima solo alle maggiori).
- **Telefono.** Vedi il passo 8: sul telefono le CLI non girano, e la 2.5.2 di Apple vieta di scaricare ed eseguire
  codice. L'app per telefono è un'altra cosa rispetto a quella per il computer.

### 2. Il primo avvio e il tutorial

- **Oggi.** Il benvenuto (`PrimoAvvio.svelte`) cerca le CLI in parallelo e le mostra come schede: «Usa Claude»,
  «Collega Claude» (la finestra «Collega», #200), «Come si installa»; in fondo «Ho una chiave API», che apre le
  Impostazioni. Il tutorial non c'è.
- **Manca.** Il tutorial interattivo, i passi 3-6 dentro il benvenuto.
- **Una cosa da sapere.** La ricerca delle CLI dietro il tutorial va bene, ma il suo risultato ha un senso diverso se
  la persona sceglie l'ambiente chiuso: le CLI trovate sul computer **non sono** nell'ambiente. Va mostrato dopo la
  scelta (decisione D2).

### 3. L'ambiente chiuso

È il punto da cui dipende tutto il resto. «Ambiente chiuso» può voler dire due cose molto diverse.

**A. La gabbia attorno a ogni lavoro** (strati 1 e 2 di #358). Si mette attorno alla CLI, e agli strumenti del canale
API, **quando partono**: scrivono solo nella cartella del progetto, non leggono le credenziali (`~/.ssh`, `~/.aws`…),
la rete passa da un elenco. Non c'è niente da creare né da scaricare, non chiede di essere amministratori, costa quasi
zero di memoria. Le CLI e i loro accessi restano sul computer.

- I mattoni ci sono su tutti e tre i sistemi (bubblewrap e Landlock su Linux, Seatbelt su macOS, AppContainer o MXC su
  Windows), con limiti noti: su Ubuntu 24.04 AppArmor blocca bubblewrap senza un profilo; Seatbelt è deprecato da
  Apple ma lo usano tutti; MXC vuole Windows 11 24H2.

**B. Un ambiente separato per tutto il lavoro**: una piccola macchina virtuale, o una distribuzione Linux tutta sua,
dove stanno le CLI, i loro accessi, i progetti e gli strumenti. È quello che immagina il proprietario. I fatti:

- **Windows.** Si appoggia a WSL 2. Accenderlo la prima volta chiede l'amministratore **una volta** e a volte un
  riavvio; poi Reasonance può crearsi la sua distribuzione con `wsl --import` (parte come root, l'utente va
  configurato). WSL di serie si prende fino a metà della memoria del computer. Docker Desktop, Podman, Rancher vogliono
  anche loro WSL o Hyper-V, e l'amministratore.
- **macOS.** `container` di Apple: solo Apple silicon, macOS 26 per tutto, password di amministratore
  all'installazione. In alternativa una macchina virtuale con il framework di Apple (come fanno Lima e Colima, macOS 13
  e successivi), che un'app può portarsi dentro.
- **Linux.** Non serve una macchina virtuale: bastano i container senza privilegi (podman) o bubblewrap; le micro
  macchine virtuali vogliono KVM.
- **Memoria a riposo** (misure non indipendenti, condizioni diverse): Docker Desktop 1,8-4,2 GB, Colima 0,5-2,1 GB,
  OrbStack 0,2-0,8 GB. **Energia: nessuna misura indipendente** per nessuno di questi su un portatile. Il criterio
  del proprietario «prestazioni per watt» oggi non si può verificare con dati pubblici: andrebbe misurato da noi.
- **L'accesso dentro l'ambiente.** Claude con il codice da incollare funziona (è il nostro modo «pagina e codice», che
  vale anche da un altro dispositivo); Codex con ChatGPT torna a `localhost:1455`, che va inoltrato nell'ambiente, o si
  usa il suo accesso con il codice del dispositivo. Le issue di Claude sull'accesso nei container sono state chiuse
  «not planned»: il codice da incollare è la strada sicura.
- **I file.** I progetti dentro l'ambiente sono veloci per l'agente; Reasonance (che resta sul computer) deve leggerli
  attraverso l'ambiente: l'Albero, il Codice, l'anteprima (il server di sviluppo dentro, la porta inoltrata). Su
  Windows i file del computer visti da WSL (`/mnt/c`) sono lenti.
- **Chi lo fa già da un'interfaccia.** DevPod (solo sul computer, legge `devcontainer.json`, ma vuole Docker), le Dev
  Containers di VS Code e JetBrains (vogliono Docker), Docker Sandboxes (una micro macchina virtuale per agente; su
  Windows senza amministratore, su Linux con KVM; la rete passa da un proxy che mette le chiavi da fuori). Le lamentele
  ricorrenti: Docker che non parte, il disco pieno, i permessi del gruppo docker, WSL che si blocca.

**Il punto del proprietario, «prima o dopo».** Reasonance si installa **prima**, sul computer, e l'ambiente nasce
**dopo**, nel tutorial. Va bene così, ma ha una conseguenza: le CLI e gli accessi che la persona ha già sul computer
restano fuori. Se sceglie l'ambiente, le CLI vanno installate e collegate di nuovo **dentro** (decisione D2).

**Che cosa protegge che cosa.** La gabbia (A) protegge il computer da ciò che fa l'agente. L'ambiente (B) protegge
anche dagli errori di installazione e dai pacchetti malevoli (gli attacchi del 2025-2026 sono passati proprio dagli
script d'installazione di npm: Shai-Hulud, Cline 2.3.0), e tiene tutto in un posto che si butta e si rifà. Nessuno dei
due protegge i file **dentro** il progetto: per quelli c'è il ripristino (#353).

### 4. «Hai un abbonamento? Con chi?»

- **Oggi.** Le CLI sono sei, con la loro ricetta nella build (#296 F1); i fornitori di chiavi sono dieci, come dati
  nel nucleo (Anthropic, OpenAI, Google, Cerebras, Groq, OpenRouter, Moonshot, Qwen, Zhipu, personalizzato).
- **Abbonamento e CLI non sono la stessa lista.** Un fornitore può avere l'abbonamento (che passa da una CLI), la
  chiave (che passa dal nucleo), o tutti e due. Alcuni «piani per programmare» sono in realtà chiavi (il Coding Plan di
  Alibaba, il piano GLM di Zhipu). E le cose cambiano: dal 18/06/2026 l'abbonamento personale Google non passa più da
  Gemini CLI ma da **Antigravity** (#359).
- **Serve** un elenco dei fornitori: per ognuno, che cosa c'è con l'abbonamento (quale add-on di CLI) e che cosa con
  la chiave (quale fornitore del nucleo). Decisione D4.
- **Al primo avvio lo store potrebbe non esserci** (niente rete, o lo store non ancora fatto). Gli add-on delle CLI
  nostre devono arrivare con l'installazione, e lo store serve per gli altri e per aggiornarli (decisione D4).

### 5a. Abbonamento → installare e collegare la CLI

- **Collegare: fatto** (#200, finestra «Collega»: il link, il codice, la chiave, il terminale; «collegata» solo
  quando l'accesso c'è davvero).
- **Installare: manca** (#361). I fatti:
  - quasi tutte le CLI hanno ora un **installatore ufficiale senza Node.js e senza amministratore**, nella cartella
    della persona: Claude Code, Codex, Qoder, Cursor, Copilot, Antigravity, Qwen (che si porta il suo Node). Restano su
    npm Gemini CLI (in pensione per i privati), opencode in parte;
  - quelli che si aggiornano da soli: Claude, Cursor, Qoder, Antigravity; gli altri no;
  - **il controllo è debole**: quasi tutti verificano solo un'impronta presa dallo stesso sito del file. Claude
    firma con GPG l'elenco delle versioni; su Windows Claude e Antigravity sono firmati (Authenticode);
  - **npm 12** (luglio 2026) non esegue più gli script d'installazione delle dipendenze: l'installazione di Claude da
    npm si rompe («claude native binary not installed»);
  - Zed e JetBrains, quando un agente vuole Node e sul computer manca, **scaricano un Node loro** (Zed fissa la
    versione, nella sua cartella), e riusano quello del computer se c'è.
- **Il modo sicuro**, raccomandato: Reasonance **non** esegue `curl | bash`. Scarica lei il file dal sito del
  fornitore, nella versione dichiarata dalla ricetta, controlla l'impronta e, dove c'è, la firma, lo mette nella sua
  cartella (o nell'ambiente), e mostra prima che cosa sta per fare. Per le CLI che vogliono Node, un Node gestito da
  Reasonance come Zed. Per gli add-on di terzi solo forme chiuse (indirizzo del fornitore più impronta), o solo la
  guida (decisione D5).

### 5b. Chiave API → provare e partire

- **Oggi: c'è, e fa più di quanto si pensi.** Con la sola chiave Reasonance è già un **agente**: legge, cerca e
  scrive i file e lancia comandi, chiusa nella cartella del progetto (fino a 40 passi per turno). La chiave si prova
  chiedendo l'elenco dei modelli e sta nel portachiavi del sistema.
- **Manca** solo che questo passo stia dentro il benvenuto invece che nelle Impostazioni.
- **Con l'ambiente chiuso** anche i comandi del canale API devono girare dentro: oggi girano sul computer.

### 6. Il tutorial continua

Da disegnare con il design system (registro «il primo incontro»): che cosa si può fare adesso, sul lavoro vero della
persona, non su un esempio finto (§1 del design system, regola 12).

### 7. Impostazioni, store, aggiornamenti

- Altre chiavi e altre CLI: ci sono (Impostazioni → La tua AI), con «Collega».
- **Una CLI che non è fra le nostre**: con gli add-on (#296 F2) Reasonance riconosce solo le CLI di cui ha la ricetta.
  Rimedio proposto: il catalogo dello store dice quale add-on serve a quale programma, così l'app dice «Ho trovato
  Cursor sul computer: c'è l'add-on per usarlo», senza eseguire niente.
- Aggiornamenti: chi aggiorna le CLI (loro da sole, o Reasonance) e gli add-on (lo store, con le difese di #267).

### 8. Più dispositivi e il telefono

**Fuori dallo studio** (il proprietario, 04/11/2026: «la versione mobile è solo quella remoto, quindi non
contempliamola»). Per memoria, dalla ricerca: nessun prodotto fa girare l'agente sul telefono, Apple 2.5.2 vieta il
codice scaricato, Tauri sul telefono non lancia processi; il telefono sarà il telecomando del proprio Reasonance, con
la #348. Le fonti restano in `ricerche.md`, sezione 3.

## L'ambiente protetto: quando nasce e dove sta

Il proprietario, 04/11/2026: «Se l'utente dice no all'inizio, può crearlo dopo l'ambiente protetto? […] reasonance è
installato fuori ma le CLI sono installate dentro un ambiente creato successivamente».

**Sì.** Reasonance resta installata sul computer e fa da telecomando; le CLI, i loro accessi e i progetti stanno
nell'ambiente. L'ambiente si crea al primo avvio (nel tutorial, come scelta consigliata) **oppure in qualunque momento
dopo**, dalle Impostazioni, e si può anche togliere. Lo regge un pezzo solo del nucleo, **l'ambiente della CLI**: tutto
ciò che riguarda una CLI (trovarla, installarla, l'accesso, la chat, gli strumenti del canale API) passa da lì, e lì si
decide se vale «il computer, con la gabbia» o «l'ambiente protetto». Le finestre, la chat e «Collega» non cambiano.

**Su Windows un dettaglio sul momento**: WSL si accende con un permesso di amministratore e a volte un riavvio. Se la
persona sceglie l'ambiente già durante l'installazione, l'installatore (che quel permesso lo chiede comunque) può
accendere WSL subito, e al primo avvio resta solo da creare l'ambiente; se lo sceglie dopo, Windows chiederà il
permesso in quel momento.

## Dove sta Reasonance (decisa il 04/11/2026)

Reasonance si installa **sul computer** e da lì crea e guida l'ambiente; non si installa dentro l'ambiente (il
proprietario: «ok»). Perché: l'app resta un'app vera (finestra, portachiavi, notifiche, voce, aggiornamenti); chi
controlla sta fuori da ciò che controlla, quindi l'agente non può toccare Reasonance; l'ambiente si butta e si rifà
senza perdere chat e impostazioni; sul Mac la scatola non ha uno schermo. Il nucleo che gira su un server, con lo
schermo nel browser, resta l'idea della #348.

## L'anteprima: dove gira il server e dove stanno i file

Il proprietario: «quando però si crea un'anteprima con un localhost, questa dove viene creata? nell'ambiente o fuori?
perché le performance cambiano parecchio».

- **Il server di sviluppo gira nell'ambiente** (`npm run dev`, Vite…): lì ci sono Node, le dipendenze e l'agente che
  lo lancia. **L'anteprima si guarda fuori**, nel palco di Reasonance, attraverso la porta inoltrata dall'ambiente al
  computer: questo passaggio aggiunge meno di un millisecondo, non è il problema.
- **Il problema sono i file.** Un server di sviluppo legge migliaia di file piccoli (`node_modules`) e aspetta gli
  avvisi del sistema quando un file cambia, per ricaricare la pagina.
  - Se il progetto sta sul computer e l'ambiente lo vede attraverso una cartella condivisa: su **Linux** va alla
    stessa velocità (nessuna macchina virtuale); sul **Mac** la condivisione VirtioFS è molto migliorata ma resta più
    lenta del disco interno sui file piccoli (misure pubbliche solo di Docker Desktop, 2022-2023: un'installazione
    Composer 25 s con VirtioFS contro 94 s col metodo vecchio); su **Windows** i file di Windows visti da WSL
    (`/mnt/c`) sono lenti, e Microsoft stessa consiglia di tenere i progetti dentro Linux. Inoltre gli avvisi di file
    cambiato possono non attraversare la condivisione, e allora la pagina non si ricarica da sola.
  - Se il progetto sta **dentro** l'ambiente, il server va veloce e la ricarica funziona; Reasonance legge i file
    attraverso il ponte (l'Albero, il Codice), e la persona li vede dal computer per un percorso dell'ambiente (su
    Windows `\\wsl.localhost\…`).
  - La via di mezzo, quella delle Dev Containers di VS Code: i sorgenti condivisi, le cartelle pesanti
    (`node_modules`, `.next`, `dist`, `.venv`) in un volume dentro l'ambiente.
- Si decide con le prove (D7): Linux condiviso; Mac e Windows, progetto dentro contro via di mezzo.

## L'hardware: la scheda grafica e il resto

Il proprietario: «sono più che altro preoccupato da applicazioni che richiedono uso intensivo di hardware (esempio
scheda grafica) che potrebbe non essere accessibile dall'ambiente».

- **Le app web** (siti, giochi e 3D nel browser con WebGL o WebGPU): la grafica la fa il browser, cioè il palco di
  Reasonance **sul computer**, con la scheda grafica vera. L'ambiente serve solo i file. Nessun problema.
- **Il calcolo sulla scheda grafica** (modelli locali, apprendimento automatico):
  - **Linux**: la scheda grafica si passa al container (NVIDIA Container Toolkit con CDI, `/dev/dri` per AMD e Intel),
    quasi alla stessa velocità;
  - **Windows**: WSL 2 usa la scheda grafica (CUDA su WSL di NVIDIA, DirectML);
  - **macOS**: il punto debole. La macchina virtuale Linux del framework di Apple non ha accelerazione grafica per il
    calcolo; libkrun (il motore di Podman e di Lima con krunkit) passa la scheda grafica attraverso Vulkan, non CUDA né
    Metal. Da verificare nelle prove.
- **Ciò che nell'ambiente Linux non si può fare**: le app per iPhone e Mac (vogliono Xcode, che c'è solo su macOS), le
  app native di Windows, i dispositivi USB (Arduino, telefoni collegati per il debug: su Windows serve `usbipd`, sul
  Mac la macchina virtuale Linux non li vede), l'emulatore di Android (vuole la virtualizzazione dentro la
  virtualizzazione), le app desktop con la loro finestra (l'ambiente non ha uno schermo, tranne WSLg su Windows).
- **Quindi** serve poter scegliere **per progetto** dove lavora l'agente: nell'ambiente (di serie) o sul computer (per
  questi casi). Sul computer, senza la gabbia (D1), l'agente lavora come oggi; resta il ripristino (#353).

## Un esempio: una webapp e un'app per iPhone

Il proprietario ha chiesto di simulare una persona che vuole «una webapp ed un app per ios», e ha corretto due punti:
Reasonance «non ha una intelligenza sua», e il modello «non ha la più pallida idea di dov'è e cosa può fare» se
nessuno glielo dice.

**I tre attori.** La **persona** decide. La **sua AI** (Claude, Codex, un modello con la chiave API) capisce la
richiesta, propone le strade, scrive il codice. **Reasonance** non pensa: ha regole fisse (che sistema è, se Xcode c'è,
che file ci sono nella cartella), offre strumenti all'AI e scelte alla persona.

**Come l'AI sa dov'è.** Reasonance glielo dice a ogni avvio, uguale per tutte le AI (in inglese, regola del progetto):

- **un'istruzione breve**: lavora in un ambiente Linux isolato, vede solo la cartella del progetto, e se servono
  programmi che esistono solo sul computer (Xcode, dispositivi USB, la scheda grafica sul Mac) chiama lo strumento
  apposito;
- **lo strumento** (nome provvisorio `request_host`), nel server MCP di Reasonance.
  Oggi il server MCP arriva a Claude, Codex, opencode e Qoder, non a Gemini e Qwen (#262); le istruzioni si passano solo
  nel modo di Claude (`--append-system-prompt`). Il canale con la chiave API le ha già (la richiesta la costruisce
  Reasonance).

**Il percorso di Giulia, sul Mac.** Scrive la richiesta → Claude (nell'ambiente) propone due strade per l'iPhone:
nativa con Xcode, o Expo/React Native → Giulia sceglie la nativa → Claude chiama lo strumento («serve il computer:
Xcode») → le regole di Reasonance controllano (è un Mac? Xcode c'è? se no: «installalo dall'App Store») → una scheda
chiede a Giulia «Creo il progetto sul Mac?» → nascono `padel-web` nell'ambiente e `padel-ios` sul Mac, con la gabbia
larga → il Simulatore iOS gira sul Mac; raggiunge il server della webapp perché Reasonance porta la sua porta sul
`localhost` del Mac; un iPhone vero ha bisogno di «rendi raggiungibile dal telefono». Su Windows o Linux un'app iPhone
nativa non si può fare (Apple compila solo sul Mac): Expo nell'ambiente, o una PWA.

**Senza l'AI**: aprendo una cartella con un `.xcodeproj` le regole propongono da sole «lavora sul computer»; e la
persona può sempre scegliere a mano, per progetto.

**I pezzi da costruire** che ne escono: il «dove lavora» di ogni progetto (ambiente o computer); lo strumento e
l'istruzione per tutte le AI (MCP anche per Gemini e Qwen, il modo di passare le istruzioni nella ricetta); le regole
sui file; «rendi raggiungibile dal telefono»; più avanti il Simulatore nel palco.

## La strategia per sistema

Il proprietario, 04/11/2026: «forse è meglio che ciascuno abbia la sua: in questo modo su macos possiamo sfruttare
apple silicon e Macos26 e le sue funzioni native senza appesantire ulteriormente […] e idem su windows e linux».

**Che cosa resta uguale per tutti.** L'ambiente è sempre un piccolo Linux, perché le CLI sono fatte per Linux, macOS e
Windows ma i loro strumenti (Node, git, i server di sviluppo) vivono meglio su Linux. Si descrive **una volta sola**,
come immagine OCI di Reasonance (il formato standard delle immagini dei container: Linux di base, Node, git, le CLI
scelte). Cambia solo il motore che la fa girare, quello nativo di ogni sistema: così ognuno usa il meglio che ha, e noi
manteniamo una ricetta sola.

Per ogni sistema due livelli: **A, la gabbia**, sempre accesa, attorno al lavoro sul computer; **B, l'ambiente
protetto**, a scelta.

### macOS

- **B, l'ambiente: Containerization di Apple** (la libreria sotto `container`, open source, Apache 2.0).
  - Ogni scatola è una macchina virtuale minuscola con l'isolamento di una macchina virtuale vera; parte in meno di un
    secondo; senza scatole accese non occupa niente.
  - Reasonance se la porta dentro, senza far installare il pacchetto `container` (che chiede la password di
    amministratore). Serve il permesso `com.apple.security.virtualization` nella firma dell'app, non l'amministratore.
  - **Vuole macOS 26 e Apple silicon** per tutto; su macOS 15 la rete fra scatole non c'è.
  - **Cautele**: Apple non spiega come incorporarla in un'altra app e la cambia a ogni versione (da fissare e
    provare); la memoria liberata dentro torna al Mac solo al riavvio della scatola; la «macchina» di `container` monta
    di serie tutta la cartella Inizio **in scrittura**: noi montiamo solo la cartella del progetto.
- **B sui Mac Intel o con macOS 13-15: una macchina virtuale Linux** con il framework di Apple, come Lima (open
  source, Apache 2.0, progetto CNCF), che Rancher Desktop si porta già dentro. Linux sui Mac Intel funziona.
- **A, la gabbia: Seatbelt** (`sandbox-exec`), quella che usano Claude Code e Codex. **Rischio**: Apple la dichiara
  superata, senza un sostituto, e potrebbe toglierla senza preavviso. Per questo su macOS conviene puntare su B.

### Windows

- **A, la gabbia: MXC** (Microsoft Execution Containers), fatto apposta per chiudere gli agenti, open source (MIT),
  con una libreria per **Rust**, il linguaggio di Reasonance. Lo usano già Codex e GitHub Copilot CLI. Il suo modo a
  processi non chiede l'amministratore (lo dice la guida di Codex). **Vuole Windows 11 24H2 o 25H2**; se sia già
  definitivo o ancora in anteprima, le fonti non concordano (Microsoft a giugno: «early preview»; la stampa a ottobre:
  «generally available»). Sui Windows più vecchi: un gettone ristretto, come fa Codex, più debole.
- **B, l'ambiente: WSL 2**, il Linux di Microsoft, che c'è **anche su Windows Home**.
  - Dal 29/09/2026 (WSL 3.0.1) ci sono anche i **container di WSL** (WSLc), con una libreria ufficiale, e MXC li sa
    usare come motore: stessa libreria di A, scatola Linux per B. In alternativa una distribuzione WSL tutta di
    Reasonance (`.wsl`, `wsl --install --from-file`).
  - Accendere WSL la prima volta chiede **l'amministratore e a volte un riavvio** (vedi sopra, «quando nasce»). Non è
    documentato se un utente senza permessi possa poi creare la sua distribuzione: va provato.
  - Di serie WSL può prendersi fino a metà della memoria; i container di WSL hanno le loro impostazioni (metà della
    memoria, spegnimento dopo 30 secondi di riposo).
  - La gabbia di Claude Code funziona dentro WSL 2 (fuori, su Windows, no).
- Su Windows 10 (ancora il 25% dei computer Windows a ottobre 2026) WSL 2 c'è, MXC no.
- Scartati: lo «spazio di lavoro degli agenti» di Windows (anteprima privata, nessuna interfaccia per altre app),
  Windows Sandbox (non c'è su Home, una sola alla volta), Hyper-V (non c'è su Home).

### Linux

- **A, la gabbia: Landlock** (più seccomp), che Reasonance mette da sé ai processi che lancia: niente
  amministratore, niente macchina virtuale, e **non la blocca** la restrizione di Ubuntu 23.10+ sugli spazi dei nomi
  (che invece ferma bubblewrap senza un profilo AppArmor). File dal kernel 5.13, rete TCP dal 6.7, UDP dalla versione 10
  (kernel 7.2). C'è la libreria Rust `landlock`.
- **B, l'ambiente: un container senza privilegi (podman rootless)**, senza macchina virtuale: il più leggero dei tre
  sistemi. Serve podman con i suoi aiutanti (`uidmap`) e le righe in `/etc/subuid`, che si installano da
  amministratore: i nostri pacchetti `.deb` e AUR li portano con sé; con l'AppImage va detto. Montiamo solo la
  cartella del progetto, con i file della persona e non di root (`--userns=keep-id`).
- **Scartati come ambiente protetto**: distrobox e toolbx, che condividono di proposito tutta la cartella Inizio
  («non è un sandbox», lo dicono loro).
- **Più forte, in futuro**: una micro macchina virtuale con KVM (Firecracker, libkrun), che vuole l'accesso a
  `/dev/kvm`.

### Che cosa vale per tutti e tre

- **L'accesso delle CLI dentro l'ambiente.**
  - Claude con il codice da incollare funziona: è il modo «pagina e codice» di «Collega».
  - Codex con ChatGPT torna a `localhost:1455`, che va inoltrato dentro, oppure si usa il suo accesso con il codice
    del dispositivo (beta, da accendere nelle impostazioni di ChatGPT). Su WSL c'è un problema aperto (il passaggio
    del gettone che fallisce).
  - Antigravity vuole il portachiavi del sistema; dentro un Linux senza sessione grafica va preparato (un portachiavi
    nell'immagine) o si usa la chiave API.
- **Le password non escono.** Gli accessi delle CLI restano dentro l'ambiente; le chiavi API restano nel portachiavi
  del computer e Reasonance le passa solo alla CLI che le usa.
- **L'energia: nessuno l'ha misurata**, per nessuno di questi motori. Va misurato da noi: `powermetrics` sul Mac,
  `powercfg /srumutil` su Windows, i contatori RAPL su Linux, con l'ambiente acceso e spento.

## Le decisioni da prendere

Ognuna con la mia raccomandazione. Non si costruisce niente di nuovo finché non sono prese.

**D1. L'ambiente protetto, per sistema. Decisa il 04/11/2026: solo l'ambiente, niente gabbia.**

- Il proprietario: «Il problema della gabbia è che un LLM dev'essere libero di installare anche librerie, dipendenze,
  accedere al web etc per esprimere la piena potenzia e la gabbia rischia di essere un limitatore ad un costo troppo
  alto rispetto invece all'ambiente»; poi: «allora toglierei del tutto la gabbia e manterrei solo l'ambiente cercando
  di ottimizzarlo il più possibile».
- Quindi: **l'ambiente è l'unica protezione**, da ottimizzare il più possibile. Dentro l'agente è libero (installa,
  va sul web, è amministratore della sua scatola); del computer vede solo la cartella del progetto. Motore nativo per
  sistema, immagine OCI unica: Containerization di Apple su macOS 26 con Apple silicon (una macchina virtuale alla
  Lima sugli altri Mac); WSL 2 su Windows (i container di WSL, o una distribuzione di Reasonance); podman senza
  privilegi su Linux. **Mai** Docker Desktop come requisito.
- Il livello A (Seatbelt, MXC, Landlock) esce dal piano. Chi non sceglie l'ambiente lavora come oggi, senza
  protezione, e lo sa (la scelta resta sua, come nel percorso del proprietario).
- Prima di costruirlo: **provare e misurare** (D7).

**D2. Le CLI già sul computer, se si sceglie l'ambiente.**

- Raccomandazione: si installano e si collegano **di nuovo dentro**, e lo fa Reasonance («Ho trovato Claude sul
  computer: nell'ambiente protetto la installo e la colleghi con un codice»).
- Copiare gli accessi dal computer è possibile, con il consenso, ma copia password in chiaro: solo come scelta
  esplicita.

**D3. L'ordine del primo avvio.**

- Raccomandazione: quello del proprietario, con un ritocco: le CLI trovate si mostrano **dopo** la scelta
  dell'ambiente.
- Ordine: benvenuto e racconto → ambiente (sì/no) → «hai un abbonamento? con chi?» → abbonamento (installa e collega)
  o chiave (incolla e prova) → il tutorial continua.

**D4. L'elenco dei fornitori e gli add-on al primo avvio.**

- Raccomandazione: un elenco dei fornitori nel nucleo (per ognuno: abbonamento → quale add-on di CLI; chiave → quale
  fornitore del nucleo). Gli add-on delle CLI nostre **arrivano con l'installazione** (il primo avvio funziona anche
  senza rete), e lo store li aggiorna e porta quelli degli altri.
- La domanda resta per fornitore, come la immagina il proprietario: «Con chi?» → «Abbonamento o chiave?».

**D5. Installare le CLI.**

- Raccomandazione: Reasonance scarica e controlla da sé (niente `curl | bash`), nella versione della ricetta, nella
  sua cartella o nell'ambiente; un Node suo solo per chi lo vuole.
- Le CLI che si aggiornano da sole possono farlo, ma Reasonance controlla che la versione sia compatibile con la
  ricetta (`minVersion`).
- Gli add-on di terzi: solo forme chiuse, oppure solo la guida.

**D6. Il telefono.** Fuori dallo studio, per decisione del proprietario: sarà il telecomando del proprio
Reasonance, con la #348.

**D7. Provare e misurare prima di costruire l'ambiente.**

- Raccomandazione: tre prove brevi, una per sistema, con un ambiente minimo (l'immagine con Node e una CLI):
  - **macOS 26**: Containerization incorporata in un'app firmata;
  - **Windows 11 Home**: WSL con i container di WSL, e MXC dalla libreria Rust; se serve l'amministratore oltre
    l'accensione di WSL;
  - **Linux**: Ubuntu 24.04 e Fedora, con podman senza privilegi e Landlock.
- Per ognuna: quanto ci mette a nascere, quanta memoria ed energia a riposo e al lavoro, se funzionano l'accesso di
  Claude, Codex e Antigravity.
- **L'anteprima**, su un progetto vero (Vite o Next): `npm install`, l'avvio del server, il tempo fra un file salvato
  e la pagina ricaricata, con il progetto nella cartella condivisa, dentro l'ambiente, e nella via di mezzo.
- **La scheda grafica**: un piccolo calcolo (llama.cpp o PyTorch) dentro l'ambiente, su ogni sistema: c'è
  l'accelerazione, e quanto vale rispetto al computer.

## Che cosa cambia nelle issue (dopo le decisioni)

- #358 (gabbia): D1 decide se la gabbia (A) è accesa di serie (la «decisione 1» ancora aperta) e aggiunge l'ambiente
  separato (B) come strato a scelta per la persona, non solo per l'azienda.
- #361 (installare una CLI): D5 e D2.
- #296 (add-on delle CLI, F2): D4, gli add-on nostri nell'installazione; il catalogo che riconosce i programmi.
- #359 (Antigravity): sale di priorità, perché l'abbonamento personale Google ormai passa da lì.
- #348 (server e azienda): il telefono come telecomando, quando arriverà.
- Nel codice, il pezzo che regge tutto: **«l'ambiente della CLI»** nel punto unico da cui partono i processi
  (`processi.rs`), da cui passano riconoscimento, installazione, accesso, chat e gli strumenti del canale API. Così
  ricette e interfaccia non cambiano, qualunque sia l'ambiente e quando nasca.
