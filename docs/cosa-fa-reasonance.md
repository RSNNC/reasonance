# Che cosa fa Reasonance (07/11/2026)

Che cosa la persona **può fare** con Reasonance oggi: i requisiti delle funzioni. Le funzioni restano tutte (la logica,
i dati, il lato Rust, le CLI); l'interfaccia che le mostra è il design system «La linea del lavoro», nell'app dal
01/12/2026 (CLAUDE.md, «L'interfaccia: il design system»). Qui di proposito **non c'è** dove stanno le cose, come si
chiamano le schermate, che aspetto hanno, in che ordine compaiono: lo dice il design system, nella sua repo
(`percorso/CONTENUTI.md`).

Le frasi tra «» sono testi che la persona legge oggi, o parole del proprietario; i testi si possono riscrivere.

## Che cos'è

Un'app per il computer (Tauri: Linux, Windows, macOS) che mette un'interfaccia sopra le AI che lavorano nel terminale
(le «CLI»: Claude Code, Antigravity, Codex, opencode, Qwen Code, Qoder) e sopra le chiavi API dei fornitori. La persona
non vede mai un terminale: chiede in parole sue, l'AI lavora nei file di una cartella sul computer, e la persona vede
il risultato (un sito, un documento, un'app) mentre nasce. Deve funzionare anche in una finestra stretta (telefono,
tablet, pieghevoli: il telefono non è un computer piccolo).

## Cominciare

- Al primo avvio: un benvenuto, poi Reasonance cerca quali AI sono installate sul computer e se hanno l'accesso.
- **Per ogni AI trovata, Reasonance propone di scaricare e installare la sua ricetta** (l'add-on che le insegna a
  lanciarla, a leggerla e a collegarla), dal sito degli add-on; si può fare anche dopo, dalle impostazioni, AI per AI.
  Nel nucleo c'è solo il riconoscimento delle AI installate (il proprietario, 08/11/2026: «le ricette non devono stare
  dentro l'app»). Oggi, finché le ricette si ultimano, sono già dentro l'app: è una situazione di prova.
- Per ogni AI: se non c'è, come si installa; se c'è ma non ha l'accesso, **collegarla dall'app**: i passi del login li
  dichiara la ricetta di ogni CLI e l'app li mostra con un elenco chiuso di pezzi (aprire un link, mostrare un codice,
  un campo per un codice, un campo per una chiave, scegliere fra opzioni, aspettare col tempo, fatto o non riuscito).
- **Più account della stessa AI** (Claude e Codex, #373): sotto la riga dell'AI nelle Impostazioni si vedono i suoi account (l'indirizzo dove la CLI lo
  dice), se ne **aggiunge** un altro («Aggiungi un account» apre «Collega» su di lui), si cambia il nome (lo vede solo chi usa Reasonance) e si rimuove
  (Reasonance dimentica l'accesso, l'account resta dov'è). Nel menu «Chi lavora con te» c'è una riga per account e la frase della testata dice con quale si
  lavora; la chat resta col suo account (per un altro la chat continua con lui, come per un'altra AI: #345), e gli errori lo nominano. Se si chiude «Collega» prima di finire, l'account nuovo non
  resta in elenco; se la pagina d'accesso dà un account che c'è già, Reasonance lo dice e non lo aggiunge due volte. Lo stesso vale per **ogni** account, anche quello di sempre, e a ogni controllo (alla fine di «Collega», all'avvio, a «Ricontrolla»): un account che risulta collegato con l'indirizzo di un altro non si usa (resta «Serve l'accesso.», e la sua riga dice perché), e uno che risulta con un indirizzo diverso da quello di prima si chiede prima di cambiarlo; «Collega» non dice «collegato» finché non ha controllato con quale account si è fatto l'accesso. Con un account solo non cambia niente. Le altre AI non
  hanno più account: la loro cartella di configurazione non è verificata (Gemini: da verificare su una CLI vera).
- In alternativa: usare una propria **chiave API** di un fornitore (provarla e salvarla; un indirizzo personalizzato).
- Ricontrollare le AI quando si vuole.
- Un'AI troppo vecchia per Reasonance lo dice, con la versione che serve e come aggiornarla.

## Chiedere e lavorare con l'AI

- Scrivere una domanda; la bozza non inviata si ricorda per ogni chat, anche dopo il riavvio.
- Allegare immagini e documenti (con la graffetta, trascinandoli, incollandoli).
- **Dettare a voce** (due modi: trascrivere, oppure conversare); farsi **leggere le risposte ad alta voce**.
- Scegliere **in quale cartella** si lavora (una cartella nuova col suo nome, o una che c'è già) e **con quale AI e quale
  modello**; scegliere **quanto ragiona** il modello, con i livelli che la sua CLI dice per lui o «Decide l'AI» (#417): si
  legge nella frase della testata, «con Claude · Ragionamento: Alto»; cambiare modello a metà chat (fra quelli della
  stessa AI), e sapere da che punto risponde l'altro, e quale livello gli resta se quello scelto non c'è nel nuovo.
- **Un'altra AI, o un altro account, nella stessa chat** (#345): dal menu «Chi lavora con te» si sceglie senza conferme, la chat resta e la scelta
  vale dalla richiesta dopo (durante un turno, dopo il turno). La chat ricorda **una sessione per ogni AI** (`sessioni`: l'id con cui la sua CLI
  riprende e fin dove ha visto la chat). L'AI nuova riceve, davanti alla prima richiesta, **una scelta della chat fatta da Reasonance, senza un
  modello che riassume** (`chat/passaggio.ts`, in inglese): la prima richiesta, l'ultima domanda e risposta, le ultime azioni (i file toccati,
  i comandi con l'esito accorciato), i ritorni a un punto, poi il resto dal più recente, fino a ~64 000 caratteri; il ragionamento, gli allegati e
  le uscite grezze non passano. Tornando a un'AI già usata riprende la sua sessione e riceve solo ciò che è successo intanto (il menu lo dice solo di chi ha davvero qualcosa
  da ricevere); se si sceglie un'altra AI e si torna a quella di prima senza mandare niente, il passaggio si annulla (la riga esce con un movimento e
  chi ascolta sente chi risponde), e il modello scelto per un'AI si ritrova tornando da lei. Se la chat ha una
  cartella, la chat intera sta in `.reasonance/chat/<nome>.md` (Markdown nella lingua dell'app, scritto dal lato Rust in modo atomico, fuori da git
  con `.git/info/exclude`, mai nel `.gitignore`), e l'AI nuova sa che c'è e può rileggerlo; la riga nel punto del cambio lo offre («Apri la chat
  salvata»). Nel canale API il testo c'è già come cronologia e la nota dice solo chi ha risposto e che cosa è stato fatto. Se il file non si scrive o
  l'AI non parte, la chat resta con l'AI di prima (anche `modelSel`) e la riga lo dice con «Riprova». «Resta poco» e il limite raggiunto offrono
  «Continua con un'altra AI»; a cambio fatto la carta esce e «Riprova la stessa domanda» rimanda la domanda all'AI nuova. Resta com'è solo la chat di una CLI
  ritirata (#359) o di un account tolto (#373): si legge, e per andare avanti si apre una chat nuova.
- Mentre l'AI lavora: vedere che cosa sta facendo adesso, in parole semplici (il passo in corso, il file, il tempo),
  e il testo che arriva frase per frase; **fermarla**; metterla in pausa.
- Dopo: che cosa è cambiato (quanti file, quali), rifare l'ultima risposta, copiarla, farsela leggere.
- Le AI lavorano **sempre in modalità autonoma** («yolo»: ogni CLI col suo flag, nella sua ricetta), così installano
  anche le dipendenze senza fermarsi a chiedere (il proprietario, 08/11/2026: «tutte le interfacce devono sempre aprirsi
  in yolo mode»). Non ci sono permessi della CLI a cui rispondere.
- Quanto spazio della conversazione è usato («il contesto»), detto in parole.
- Esempi per cominciare, al posto della pagina bianca.
- Gli errori detti in parole: che cosa è successo e che cosa fare; l'errore vero a richiesta. Se un'AI perde l'accesso,
  ricollegarla da lì.
- Il proprietario: in chat **frasi che capisce chiunque**; chi vuole saperne di più trova a richiesta il
  **ragionamento** dell'AI, il **nome vero di ogni strumento**, i dati esatti e il risultato («i messaggi devono essere a
  prova di deficiente e se c'è un utente esperto che vuole saperne di più, controllando anche il reasoning, clicca e si
  apre»).

## I file e i risultati

- **L'anteprima** di ciò che l'AI costruisce: i siti serviti in locale si vedono dentro Reasonance mentre crescono; si
  possono scegliere elementi della pagina per commentarli all'AI; l'anteprima si può staccare in una finestra sua.
- **La chat più grande** (#418): al computer il confine fra la chat e il risultato si trascina (col mouse, col dito su un
  tablet, con le frecce: il 5% della finestra, Maiusc il 20%; il doppio clic torna alla misura di serie) e la larghezza si
  ricorda; «Mostra solo la chat» (Ctrl B, ⌘B sul Mac) nasconde il risultato e la chat diventa una colonna da leggere, con
  la linea del lavoro sotto il campo (compatta se la finestra è più bassa di 768 px); si riapre da «La pagina». Se
  l'AI cambia qualcosa mentre il risultato è nascosto non lo riapre in faccia: un segno su «La pagina» lo dice. Al
  telefono e nella finestra stretta niente cambia. Il confine c'è anche nella schermata iniziale (#423), fra la chat
  nuova e «I tuoi progetti», con la stessa misura ricordata e la stessa tastiera (lì non c'è un risultato da nascondere:
  niente «Mostra solo la chat»); da fermo si vede, con una riga sottile e una pastiglia, e col contrasto alto la riga
  prende il colore del testo.
- **La casa col progetto** (#426): una chat nuova che ha già la sua cartella (l'app aperta con `reasonance .` dal terminale,
  «Apri una cartella» nella casa, una chat nuova dentro un progetto) mostra a destra il progetto, non «I tuoi progetti»: il
  sito se è acceso; «Avvia il progetto» (senza chiedere all'AI) se si può avviare; «Mostra il sito della cartella» se c'è
  un `index.html`; «Questa cartella non ha una pagina» se la cartella è vuota. Con un sito o una pagina gli esempi «Per
  cominciare» parlano del progetto (spiegarlo, cambiare i colori, aggiungere una pagina); in una cartella vuota restano
  quelli di sempre. «La storia» comincia con la prima richiesta, che non muove niente a destra. «Nuova chat» e Ctrl N
  restano nel progetto (e il sito resta); i progetti si vedono da «I tuoi progetti» nel menu del progetto. Al telefono e
  nella finestra stretta il progetto è una figurina sopra il saluto (una riga, sugli schermi bassi o col testo grande) che
  apre «La pagina».
- **Il codice**: l'albero dei file del progetto, un file aperto con i colori del codice, un markdown anche «letto»;
  un'immagine si guarda (adattata o a grandezza vera, con le misure).
- I **file nominati in una risposta** si aprono: il testo nel codice alla riga giusta, le immagini in anteprima
  (anche in miniatura sotto la risposta), gli altri (documenti, PDF) con il programma del computer; un programma non si
  lancia, si mostra nella cartella. Ogni file dice prima dove si aprirà.
- **Le domande dell'agente** (#356): quando l'AI ha bisogno di una scelta della persona la chiede, e **mai una decisione
  presa da sola** (il proprietario, 03/11/2026: niente risposte già pronte con i pulsanti, nessun limite di tempo, niente
  «dopo 60 secondi decido io»). La domanda sta in chat al posto dell'esito («Claude ti chiede: …»), il punto della linea
  aspetta, il campo diventa «Rispondi a Claude» e ha il fuoco; si risponde scrivendo, come a qualunque messaggio, e finché
  non si risponde non succede niente. Se la finestra è dietro il sistema dice «Claude ti chiede una cosa» (mai le parole
  dell'AI). Come: le istruzioni che Reasonance dà al modello dicono di scrivere la domanda come ultimo paragrafo e
  fermarsi; una risposta che finisce su una domanda è una domanda; se la CLI mostra lo strumento delle domande
  (`AskUserQuestion`) e il modello lo chiama, il turno si ferma lì e la domanda si mostra (le scelte come parole, mai
  come pulsanti); Claude parte senza quello strumento (`--disallowedTools`). Con Codex non c'è un evento da leggere (lo
  strumento è offerto ma risponde «unavailable in Default mode»): lì vale solo il testo.
- **Le anteprime dei documenti** (#388, D13, D20): nella cartella, sotto «Apri con il programma del computer», un PDF, un
  documento Word (docx), un foglio (xlsx, xlsm, xlsb, xls, ods) o un CSV si **guardano** senza uscire; per lavorarci si
  apre il file col programma del computer (niente modifica dentro Reasonance). Tutto in locale, nessun servizio. Il PDF si
  disegna pagina per pagina (le prime 30); il Word come testo che scorre, dentro una cornice isolata e senza link; il foglio
  come tabella (le prime 500 righe e 40 colonne, schede a segmenti, i valori e non le formule). I file sono di chiunque: oltre i
  limiti (misura del file, voci e misura vera dello zip, pagine, righe) o se non si leggono, una frase dice perché e resta il
  programma del computer. Il nome nella risposta continua ad aprire col programma del computer: l'anteprima è nella cartella.
- **Tornare a prima di una risposta**: prima di ogni turno Reasonance fotografa i file della cartella (anche ciò che fa
  un comando nel terminale); poi si può tornare a com'erano prima di quella risposta, dopo aver visto che cosa cambia,
  e **annullare il ritorno** anche più tardi. L'AI viene avvisata al messaggio dopo. Una cartella troppo grande non ha il
  punto, e lo si dice.
- **La storia della chat**: tutte le domande, le azioni, i ritorni e gli annullamenti con l'**ora del dispositivo** della
  persona (mai quella del modello), divisi per giorno (il proprietario: «una vera e propria timeline con tanto di
  timestamp … il log dell'attività di quella chat»).

## Le chat e i progetti

- Le chat si ricordano (trascrizione, cartella, modello, sessione dell'AI per riprendere), raggruppate per progetto.
- Nuova chat (anche da tastiera), rinominare, eliminare; cambiare chat quando si vuole. Lasciare una chat mentre lavora
  ferma la sua AI (deciso: #99, #308: ogni CLI accesa pesa 150-190 MB); tornandoci si deve vedere la risposta a metà e
  che si è fermata (oggi no: difetto aperto l'08/11/2026).
- I progetti della persona, ognuno con la sua cartella; aprirne uno; la cartella dei progetti si può cambiare.
- Aprire una cartella da fuori (#404): `reasonance <cartella>` apre una chat nuova in quella cartella; con l'app già aperta
  la seconda chiamata non apre un'altra finestra, porta avanti quella che c'è. Su Linux passa da D-Bus: senza un bus di
  sessione si apre una seconda finestra. Su Wayland il sistema può rifiutare di portare la finestra davanti.
- Una chat di un'AI ritirata (Gemini CLI) resta da leggere e si continua con un'altra AI.

## Le impostazioni

- Le AI: quali usare, scaricare e installare la ricetta di ciascuna AI trovata, collegarle, i modelli da offrire; le
  chiavi API.
- I progetti: la cartella dei progetti; **Reasonance fra gli autori dei commit** (10/12/2026, acceso di serie): quando
  un'AI lanciata da Reasonance salva il lavoro con git, il commit finisce con «Co-authored-by: Reasonance» (l'account
  GitHub `REASONANCE-BUILD`, creato apposta) e su GitHub Reasonance compare accanto alla persona. Vale per tutte le CLI,
  perché la riga la mette git (gli hook che Reasonance dà alla sola sessione, `coautore.rs`), non il modello; nessun file
  del progetto si tocca, gli hook del progetto girano ancora, mai nei merge. Spento, vale dalle chat che cominciano dopo.
- L'aspetto: lingua, tema, **misura del testo** (decisione del proprietario: fino al 200%, ingrandendo tutta
  l'interfaccia come uno zoom, anche con Ctrl/Cmd + − 0, ricordata), contrasto, movimento ridotto, modalità tranquilla,
  accelerazione grafica (Linux).
- La voce: lettura ad alta voce, dettatura e il suo modo, il pacchetto voce (scaricarlo, provarlo, eliminarlo), le
  notifiche del sistema, i suoni di stato, quanto annuncia il lettore di schermo.
- Le notifiche del sistema (#355): quando un turno finisce, si ferma per un errore o arriva al limite d'uso e la finestra
  non è in primo piano, il sistema lo dice («Claude ha finito in Ciclofficina Rossi», «Claude si è fermato: limite
  d'uso») e un clic riporta alla chat. Una per turno, al massimo cinque al minuto, senza suono (i suoni sono a parte),
  mai col testo dell'AI. Si spengono da Impostazioni → Voce e lettura; «non disturbare» è quello del sistema. Dove il
  sistema lo permette: su Wayland il clic può non riuscire a portare la finestra davanti (apre comunque la chat).
- Gli aggiornamenti: automatici, controllare, scaricare, riavviare; un avviso quando c'è una versione nuova.

## Per tutti, sempre

- Tutto da tastiera, con le scorciatoie; il lettore di schermo sente ciò che succede (il passo in corso, la fine, gli
  esiti) senza essere sommerso.
- Movimento ridotto, testo che cresce, contrasto alto, voce. L'accessibilità formale (WCAG) si verifica alla fine, per
  decisione del proprietario; queste si fanno sempre.
- La finestra ha la sua barra del titolo disegnata dall'app (Riduci, Ingrandisci, Chiudi), perché su Linux Wayland il
  sistema non la dà.

## Che cosa si conserva dove (da non perdere nel rifacimento)

Le chat, le bozze, le preferenze e le chiavi stanno dove stanno oggi (archivio su disco, `localStorage` con le loro
chiavi, portachiavi del sistema): l'elenco esatto è nel codice (`apps/desktop/src/lib/preferences.svelte.ts`,
`apps/desktop/src/lib/chat/`, `apps/desktop/src-tauri/src/archivio*.rs`). Se il nuovo design cambia una chiave, le scelte di
chi usa già l'app si perdono: si migra.
