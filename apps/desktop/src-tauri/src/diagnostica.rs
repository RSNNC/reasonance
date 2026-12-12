//! **Diagnosi della RAM (#235)** — variabili d'ambiente di SOLA misura, inerti in produzione.
//!
//! ## Perché esiste questo modulo
//! Sull'hardware reale il WebProcess tiene ~739MB di memoria grafica (GTT — e su una APU la GTT *è*
//! RAM di sistema). Cinque ipotesi sono già cadute, tutte per misura: non sono gli effetti (il vetro
//! costa 27MB), non è un leak (la cifra è immobile per minuti), non è l'RSS che mente (la memoria è
//! privata), non è la geometria (una finestra piccola ne tiene comunque 637), e non è una seconda
//! webview (non ne creiamo più).
//!
//! Resta un fatto che nessuna ipotesi spiega: **la stessa identica interfaccia, nello stesso motore
//! WebKit e sulla stessa GPU, costa 236MB dentro MiniBrowser e 739MB dentro Tauri**. Quattrocento
//! megabyte di differenza che non sappiamo attribuire.
//!
//! Ma quel confronto è ancora **sporco**: le due finestre non hanno la stessa dimensione, e i buffer
//! di compositing scalano con l'area. Finché non misuriamo *a parità di pixel* non possiamo
//! concludere niente — e in questa issue le conclusioni affrettate hanno già perso 5 a 0.
//!
//! ## Cosa fanno queste variabili
//! - `REASONANCE_DIAG_SIZE=800x600` — forza la finestra a una dimensione **esatta**, per confrontare
//!   mele con mele (MiniBrowser si apre a 800x600).
//! - `REASONANCE_DIAG_BLANK=1` — carica una **pagina vuota** al posto della nostra interfaccia. È il
//!   pavimento nudo della webview di Tauri: se sono 500MB, la cura non tocca l'interfaccia; se sono
//!   50MB, il costo è nostro e sta nel CSS/DOM.
//! - `REASONANCE_DIAG_CSS='.grain{display:none}'` — inietta una regola CSS, per spegnere un pezzo
//!   dell'interfaccia e vederne il costo. La bisezione fatta in MiniBrowser era rumorosa perché la
//!   sua finestra si apre alla dimensione che vuole lui: qui la finestra è bloccata da `_SIZE`, l'app
//!   è la stessa, e l'unica variabile che cambia è la regola.
//!
//! ## Il risultato che ha ribaltato l'indagine
//! Pagina vuota: **6 MB** di memoria grafica. La stessa finestra con la nostra interfaccia: **370 MB**.
//! La webview di Tauri è innocente — il costo è tutto nel nostro CSS/DOM. Ed è la notizia migliore
//! possibile: è codice nostro, e la cura vale su tutte le piattaforme, non solo su Linux.
//!
//! Senza queste variabili questo modulo **non fa assolutamente nulla**: nessun ramo, nessun effetto.
//! Non è codice di prodotto travestito da diagnosi — è uno strumento, e come tale va via quando la
//! misura è finita.

use tauri::{AppHandle, LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder};

const SIZE: &str = "REASONANCE_DIAG_SIZE";
const BLANK: &str = "REASONANCE_DIAG_BLANK";
const CSS: &str = "REASONANCE_DIAG_CSS";

/// "800x600" → (800.0, 600.0). Una sintassi sbagliata è un errore dell'operatore, non un default
/// silenzioso: meglio dirlo che misurare per mezz'ora la finestra sbagliata.
fn leggi_dimensione(raw: &str) -> Option<(f64, f64)> {
    let (l, a) = raw.split_once(['x', 'X'])?;
    let l: f64 = l.trim().parse().ok()?;
    let a: f64 = a.trim().parse().ok()?;
    (l > 0.0 && a > 0.0).then_some((l, a))
}

/// Blocca la dimensione della finestra e, se richiesto, sostituisce l'interfaccia con una pagina vuota.
/// Il CSS di diagnosi NON si inietta qui: va messo prima del primo disegno, e ci pensa `on_page_load`
/// (vedi `su_inizio_pagina`).
pub fn applica(app: &AppHandle) {
    let dimensione = std::env::var(SIZE).ok().and_then(|v| {
        let d = leggi_dimensione(&v);
        if d.is_none() {
            eprintln!("[diagnosi] {SIZE}=\"{v}\" non è una dimensione valida (attesa: 800x600) — ignorata");
        }
        d
    });
    let vuota = std::env::var_os(BLANK).is_some();

    // #237: il ciclo di ridimensionamento automatico, se richiesto.
    avvia_resize(app);
    // #58: cosa c'è davvero negli appunti (bug «l'immagine incollata non arriva»).
    prova_clipboard(app);

    if !vuota && dimensione.is_none() {
        return; // il caso normale: nessuna variabile, nessun effetto
    }

    if vuota {
        let (l, a) = dimensione.unwrap_or((1280.0, 800.0));
        // La finestra nuova si crea PRIMA di chiudere quella vera: Tauri esce quando l'ultima finestra
        // sparisce, e chiudendo `main` per prima l'app morirebbe invece di misurare.
        let nuova = WebviewWindowBuilder::new(
            app,
            "diag",
            WebviewUrl::External("about:blank".parse().expect("about:blank è un URL valido")),
        )
        .title("Reasonance — diagnosi RAM (pagina vuota)")
        .inner_size(l, a)
        .build();

        match nuova {
            Ok(_) => {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.close();
                }
                eprintln!("[diagnosi] PAGINA VUOTA in una finestra {l}x{a}: è il pavimento nudo della webview.");
            }
            Err(e) => eprintln!("[diagnosi] non sono riuscito ad aprire la pagina vuota: {e}"),
        }
        return;
    }

    if let Some((l, a)) = dimensione {
        match app.get_webview_window("main") {
            Some(w) => {
                if let Err(e) = w.set_size(LogicalSize::new(l, a)) {
                    eprintln!("[diagnosi] non sono riuscito a ridimensionare la finestra: {e}");
                } else {
                    eprintln!("[diagnosi] finestra forzata a {l}x{a} (logici).");
                }
            }
            None => eprintln!("[diagnosi] la finestra `main` non esiste: niente da ridimensionare"),
        }
    }
}

/// **Incolla-immagine (#58)** — cosa vede DAVVERO l'app negli appunti?
///
/// Segnalazione: `Ctrl+C` su un'immagine, `Ctrl+V` nella chat, e non succede niente. Il gestore
/// dell'incolla (`Composer.svelte`) ha due porte da cui l'immagine può essere respinta **prima** di
/// arrivare al recupero:
///
/// ```js
/// const hasText = (e.clipboardData?.getData('text') ?? '') !== '';
/// if (hasText || !canAttach) return;   // ← se c'è ANCHE del testo, rinuncia all'immagine
/// ```
///
/// Copiando un'immagine, molti programmi mettono negli appunti **anche** una stringa (il percorso del
/// file, dell'HTML, un URI). Se è così, noi vediamo «c'è del testo» e **buttiamo via l'immagine**.
///
/// Questa sonda legge gli appunti con lo stesso plugin che usa l'app e dice cosa c'è: immagine sì/no,
/// testo sì/no. È l'unica informazione che distingue le due cause — e senza, si va a indovinare.
#[cfg(target_os = "linux")]
pub fn prova_clipboard(app: &AppHandle) {
    if std::env::var_os("REASONANCE_DIAG_CLIPBOARD").is_none() {
        return;
    }
    use tauri_plugin_clipboard_manager::ClipboardExt;

    let cb = app.clipboard();

    match cb.read_image() {
        Ok(img) => eprintln!(
            "[appunti] IMMAGINE: sì — {}x{} px, {} byte grezzi",
            img.width(),
            img.height(),
            img.rgba().len()
        ),
        Err(e) => eprintln!("[appunti] IMMAGINE: no ({e})"),
    }

    match cb.read_text() {
        Ok(t) if t.is_empty() => eprintln!("[appunti] TESTO: vuoto"),
        Ok(t) => eprintln!(
            "[appunti] TESTO: sì — {} caratteri: «{}»",
            t.chars().count(),
            t.chars().take(80).collect::<String>()
        ),
        Err(e) => eprintln!("[appunti] TESTO: no ({e})"),
    }

    eprintln!(
        "[appunti] ⇒ se c'è SIA immagine SIA testo, il gestore dell'incolla si arrende sul testo\n\
         [appunti]   e l'immagine va persa: è il bug. Se l'immagine non c'è affatto, il problema\n\
         [appunti]   è a monte (cosa mette negli appunti il programma da cui copi)."
    );
}

#[cfg(not(target_os = "linux"))]
pub fn prova_clipboard(_app: &AppHandle) {}

/// **#237 — il picco durante il ridimensionamento**, riprodotto senza mano umana.
///
/// Il picco (630MB → 2067MB di memoria grafica, poi rientra) l'abbiamo visto una volta sola, con
/// l'utente che trascinava un angolo. Non è una misura: è un aneddoto. Qui la finestra la ridimensiona
/// l'app, a passi controllati, sempre uguali — così il fenomeno si può misurare, e soprattutto si può
/// misurare se una contromisura funziona.
///
/// `REASONANCE_DIAG_RESIZE=passi` (es. `40`): dopo l'avvio, la finestra fa un ciclo
/// piccola → grande → piccola in `passi` scatti, uno ogni 60ms — cioè press'a poco la cadenza di un
/// trascinamento vero.
#[cfg(target_os = "linux")]
pub fn avvia_resize(app: &AppHandle) {
    let Ok(raw) = std::env::var("REASONANCE_DIAG_RESIZE") else {
        return;
    };
    let passi: u32 = raw.trim().parse().unwrap_or(40);
    let Some(w) = app.get_webview_window("main") else {
        return;
    };

    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(20)); // l'app deve essersi assestata
        eprintln!("[diagnosi] RESIZE: inizio ({passi} scatti)");

        let (min_l, min_a) = (800.0_f64, 600.0_f64);
        let (max_l, max_a) = (1400.0_f64, 900.0_f64);

        for i in 0..=passi {
            // triangolo: cresce fino a metà, poi torna indietro. Come un trascinamento avanti e indietro.
            let t = if i <= passi / 2 {
                f64::from(i) / f64::from(passi / 2)
            } else {
                1.0 - (f64::from(i - passi / 2) / f64::from(passi / 2))
            };
            let l = min_l + (max_l - min_l) * t;
            let a = min_a + (max_a - min_a) * t;
            // ⚠️ NON ignorare l'esito: la prima versione faceva `let _ =` e il ciclo "girava"
            // stampando inizio e fine mentre la finestra non si muoveva di un pixel. Uno strumento
            // che fallisce in silenzio è peggio di nessuno strumento — misuravo il nulla.
            if let Err(e) = w.set_size(LogicalSize::new(l.round(), a.round())) {
                eprintln!("[diagnosi] RESIZE: set_size({l}x{a}) FALLITO: {e}");
                return;
            }
            if i % 10 == 0 {
                // controprova: la finestra sta davvero cambiando?
                match w.inner_size() {
                    Ok(s) => eprintln!("[diagnosi] RESIZE: passo {i} → chiesto {l:.0}x{a:.0}, la finestra è {}x{}", s.width, s.height),
                    Err(e) => eprintln!("[diagnosi] RESIZE: non leggo la dimensione: {e}"),
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(120));
        }

        eprintln!("[diagnosi] RESIZE: finito");
    });
}

#[cfg(not(target_os = "linux"))]
pub fn avvia_resize(_app: &AppHandle) {}

/// Il JavaScript che mette la regola CSS nella pagina, da eseguire **prima del primo disegno**.
///
/// ## ⚠️ L'errore che questo corregge, ed è grosso
/// La prima versione iniettava il CSS **cinque secondi dopo l'avvio**. Sembrava ragionevole (bisogna
/// pur aspettare che il documento esista) ed era sbagliato: a quel punto la pagina è già stata
/// disegnata e i buffer sono già stati allocati — e **WebKit non li restituisce più**. Nascondere
/// l'intero `body` non liberava un megabyte, e stavo per concluderne che "la memoria non dipende dal
/// contenuto". Falso: dipende da cosa la pagina disegna **la prima volta**. Una pagina vuota costa 6MB,
/// la nostra 367.
///
/// Quindi la regola dev'essere lì **prima** che il primo fotogramma esista. `on_page_load` con evento
/// `Started` arriva quando il documento è appena nato: `document.head` può non esistere ancora, ma
/// `documentElement` sì — ed è a lui che si appende.
fn script_iniziale(regola: &str) -> String {
    let letterale = serde_json::to_string(regola).unwrap_or_else(|_| "\"\"".into());
    let eco = std::env::var("REASONANCE_DIAG_ECHO").unwrap_or_default();
    let eco_lit = serde_json::to_string(&eco).unwrap_or_else(|_| "\"\"".into());
    // `REASONANCE_DIAG_CALM=1` accende la modalità tranquilla.
    //
    // ⚠️ Non basta mettere l'attributo `data-calm` sull'`<html>`: l'app, quando monta, RILEGGE la
    // preferenza da localStorage e — non trovandola — **rimuove l'attributo** (a11y-media.ts). Il
    // primo tentativo misurava quindi una modalità che veniva spenta un istante dopo, e l'eco lo ha
    // beccato: `calm=no`, ombre e vetri ancora accesi.
    // Si scrive la PREFERENZA, che è ciò che farebbe l'utente accendendo l'interruttore: il no-FOUC
    // inline la legge e applica l'attributo prima del primo disegno, e l'app poi la conferma.
    // `REASONANCE_DIAG_CALM=1` accende, `=0` SPEGNE. Lo spegnimento esplicito serve: la preferenza
    // resta scritta nel localStorage, e una misura successiva la eredita senza accorgersene — è già
    // successo, e ha contaminato una misura che credevo pulita.
    let calm = match std::env::var("REASONANCE_DIAG_CALM").as_deref() {
        Ok("0") | Ok("off") => {
            "try{localStorage.setItem('reasonance-calm','off');}catch(e){}\
             document.documentElement.removeAttribute('data-calm');"
        }
        Ok(_) => {
            "try{localStorage.setItem('reasonance-calm','on');}catch(e){}\
             document.documentElement.setAttribute('data-calm','on');"
        }
        Err(_) => "",
    };
    // #237 — LA CONTROMISURA DA MISURARE (`REASONANCE_DIAG_LEGGERO=1`).
    //
    // Il picco durante il trascinamento è ~3x la memoria a regime, ed è fatto di GENERAZIONI di
    // buffer: WebKit rialloca l'intero set per ogni dimensione intermedia e non libera subito i
    // vecchi. Quel set è tanto più grande quanti sono gli STRATI COMPOSITI.
    //
    // L'idea: mentre l'utente trascina, spegnere vetro e ombre (meno strati → set più piccoli → picco
    // più basso), e riaccenderli appena molla. Costa un lampo di "piattezza" durante il drag, che è
    // proprio il momento in cui nessuno guarda gli effetti.
    //
    // ⚠️ Il listener fa UNA cosa sola (un attributo) ed è protetto da un timer: NON deve fare lavoro
    // per fotogramma. È esattamente l'errore che in Tauri#6754 aveva fatto esplodere la memoria — lì
    // l'app chiamava un'API pesante dentro l'handler del resize, e la colpa era dell'app, non del
    // framework. Qui si tocca un attributo e basta.
    let leggero = if std::env::var_os("REASONANCE_DIAG_LEGGERO").is_some() {
        r#"(function(){
             var e = document.documentElement, t = null;
             var s = document.createElement('style');
             s.textContent = 'html[data-resizing] *,html[data-resizing] *::before,html[data-resizing] *::after{'
                           + 'backdrop-filter:none!important;-webkit-backdrop-filter:none!important;'
                           + 'box-shadow:none!important}'
                           + 'html[data-resizing] .backdrop{display:none!important}';
             (document.head || e).appendChild(s);
             window.addEventListener('resize', function(){
               if (!t) e.setAttribute('data-resizing','1');   // primo evento del drag
               clearTimeout(t);
               t = setTimeout(function(){                      // 250ms di quiete = il drag è finito
                 t = null;
                 e.removeAttribute('data-resizing');
               }, 250);
             }, { passive: true });
           })();"#
    } else {
        ""
    };

    format!(
        r#"(function(){{
             {calm}
             {leggero}
             var css = {letterale};
             var s = document.createElement('style');
             s.setAttribute('data-diagnosi','1');
             s.textContent = css;
             (document.head || document.documentElement).appendChild(s);

             // La pagina deve DIMOSTRARE che la regola c'era prima del disegno: `eval` che ritorna Ok
             // non prova nulla, e su questo ci sono già cascato una volta.
             var eco = {eco_lit};
             if (eco) {{
               // ⚠️ NON su 'load': lì l'interfaccia non è ancora montata (12 elementi in croce) e
               // «zero ombre accese» sarebbe vero solo perché non c'è ancora niente — uno zero che
               // non prova nulla. Si conta a interfaccia costruita.
               window.addEventListener('load', function(){{ setTimeout(function(){{
                 try {{
                   var b = document.body, st = getComputedStyle(b);
                   // Conto quanto è rimasto ACCESO: è l'unico modo di sapere se la modalità ha
                   // davvero spento qualcosa, invece di fidarsi del fatto che l'attributo ci sia.
                   var ombre = 0, vetri = 0;
                   document.querySelectorAll('*').forEach(function(e){{
                     var s = getComputedStyle(e);
                     if (s.boxShadow && s.boxShadow !== 'none') ombre++;
                     var bf = s.backdropFilter || s.webkitBackdropFilter;
                     if (bf && bf !== 'none') vetri++;
                   }});
                   // Cosa c'e' DAVVERO nel DOM dell'app vera? In MiniBrowser il nostro JS muore
                   // presto (niente API Tauri) e non lo si vede. Qui invece gira tutto: e' l'unico
                   // posto dove si puo' scoprire chi si mangia la memoria della GPU a pagina spenta.
                   var pesanti = [];
                   document.querySelectorAll('img,canvas,video,iframe,svg').forEach(function(e){{
                     var r = e.getBoundingClientRect();
                     var w = e.naturalWidth || e.width || r.width || 0;
                     var h = e.naturalHeight || e.height || r.height || 0;
                     pesanti.push(e.tagName.toLowerCase() + ':' + Math.round(w) + 'x' + Math.round(h));
                   }});
                   fetch(eco + '/verifica?applicata=' + (document.querySelector('style[data-diagnosi]') ? 'si' : 'NO')
                         + '&calm=' + (document.documentElement.getAttribute('data-calm') || 'no')
                         + '&ombre_accese=' + ombre
                         + '&vetri_accesi=' + vetri
                         + '&body_display=' + st.display
                         + '&elementi=' + document.querySelectorAll('*').length
                         + '&img=' + document.querySelectorAll('img').length
                         + '&canvas=' + document.querySelectorAll('canvas').length
                         + '&video=' + document.querySelectorAll('video').length
                         + '&iframe=' + document.querySelectorAll('iframe').length
                         + '&svg=' + document.querySelectorAll('svg').length
                         // I pixel FISICI della finestra: e' il numero che fa quadrare i conti sulla
                         // memoria. Un buffer costa larghezza x altezza x 4 byte, e con lo scaling del
                         // desktop una finestra "800x600" puo' essere 1600x1200 pixel veri: quattro
                         // volte la memoria, a parita' di finestra.
                         + '&dpr=' + window.devicePixelRatio
                         + '&css_px=' + window.innerWidth + 'x' + window.innerHeight
                         + '&pixel_veri=' + Math.round(window.innerWidth * window.devicePixelRatio)
                           + 'x' + Math.round(window.innerHeight * window.devicePixelRatio)
                         + '&un_buffer_MB=' + (window.innerWidth * window.devicePixelRatio
                           * window.innerHeight * window.devicePixelRatio * 4 / 1048576).toFixed(1)
                         + '&pesanti=' + encodeURIComponent(pesanti.slice(0,12).join(' | '))
                         // Il selettore del modello: cosa c'è davvero nel menu, e cosa dicono le
                         // preferenze dei canali. Serve per il bug «non posso scegliere Codex».
                         + '&canali=' + encodeURIComponent((function(){{
                             try {{ return localStorage.getItem('reasonance-channels') || '(assente)'; }}
                             catch (e) {{ return '(errore)'; }}
                           }})())
                         // ⚠️ il menu si legge DOPO che il framework ha aggiornato il DOM: leggerlo
                         // subito dopo il click dava «nessuna voce» — un bug dello strumento, non
                         // dell'app. Qui si apre, si aspetta un giro, e si riferisce a parte.
                         + '&selettore=' + encodeURIComponent((function(){{
                             var b = document.querySelector('[role=combobox]');
                             if (!b) return '(non trovato)';
                             var stato = 'testo=' + b.textContent.trim()
                                       + ' disabilitato=' + (b.disabled ? 'SI' : 'no');
                             b.click();
                             setTimeout(function(){{
                               var voci = [].slice.call(document.querySelectorAll('[role=option]'))
                                            .map(function(o){{ return o.textContent.trim(); }});
                               // ⚠️ Il DOM non è lo SCHERMO. Le voci possono esistere ed essere
                               // invisibili: tagliate da un antenato con overflow:hidden, coperte,
                               // o fuori dalla finestra. Il primo test leggeva solo il DOM e diceva
                               // "8 voci, tutto a posto" mentre l'utente non vedeva NIENTE.
                               var lb = document.querySelector('[role=listbox]');
                               var vis = '(listbox assente)';
                               if (lb) {{
                                 var r = lb.getBoundingClientRect();
                                 var cs = getComputedStyle(lb);
                                 // chi mi taglia? risalgo gli antenati in cerca di overflow non-visible
                                 var tagliato = 'nessuno', p = lb.parentElement;
                                 while (p && p !== document.body) {{
                                   var ps = getComputedStyle(p);
                                   if (ps.overflow !== 'visible' || ps.overflowX !== 'visible' || ps.overflowY !== 'visible') {{
                                     var pr = p.getBoundingClientRect();
                                     if (r.top < pr.top - 1 || r.bottom > pr.bottom + 1 || r.left < pr.left - 1 || r.right > pr.right + 1) {{
                                       tagliato = (p.className||p.tagName) + ' overflow=' + ps.overflow + '/' + ps.overflowY;
                                       break;
                                     }}
                                   }}
                                   p = p.parentElement;
                                 }}
                                 // e il punto centrale del listbox: chi c'è davvero lì sopra?
                                 var cx = Math.round(r.left + r.width/2), cy = Math.round(r.top + 12);
                                 var sopra = document.elementFromPoint(cx, cy);
                                 vis = 'rect=' + Math.round(r.left) + ',' + Math.round(r.top)
                                     + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)
                                     + ' display=' + cs.display + ' visibility=' + cs.visibility
                                     + ' opacity=' + cs.opacity + ' zindex=' + cs.zIndex
                                     + ' fuori_finestra=' + (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth ? 'SI' : 'no')
                                     + ' tagliato_da=' + tagliato
                                     + ' in_cima_al_punto=' + (sopra ? (sopra.closest('[role=listbox]') ? 'il menu' : 'ALTRO: ' + (sopra.className || sopra.tagName)) : 'niente');
                               }}
                               fetch(eco + '/menu?voci=' + encodeURIComponent(voci.join(' | ') || '(VUOTO)')
                                     + '&quante=' + voci.length
                                     + '&visibilita=' + encodeURIComponent(vis)).catch(function(){{}});
                             }}, 600);
                             return stato;
                           }})())
                         // La pillola delle schede: nello screenshot dell'utente il contenuto e'
                         // schiacciato a destra, ma nel dev server e' simmetrica. Chiediamolo all'app VERA.
                         + '&pillola=' + encodeURIComponent((function(){{
                             var sw = document.querySelector('.view-switch');
                             if (!sw) return 'assente';
                             var r = sw.getBoundingClientRect();
                             var p = sw.children[0], u = sw.children[sw.children.length-1];
                             var i = p.querySelector('svg'), t = u.querySelector('.etichetta') || u;
                             if (!i) return 'senza icona';
                             var ri = i.getBoundingClientRect(), rt = t.getBoundingClientRect();
                             return 'sx=' + (ri.left - r.left).toFixed(1)
                                  + ' dx=' + (r.right - rt.right).toFixed(1)
                                  + ' larghezza=' + r.width.toFixed(1)
                                  + ' overflow=' + (sw.scrollWidth > sw.clientWidth + 1 ? 'SI' : 'no')
                                  + ' font=' + getComputedStyle(u).fontSize;
                           }})())).catch(function(){{}});
                 }} catch (e) {{}}
               }}, 8000); }});
             }}
           }})();"#
    )
}

/// Da chiamare in `on_page_load` all'evento `Started`: è il momento in cui il documento è appena nato
/// e non ha ancora disegnato niente. Iniettare dopo sarebbe inutile (i buffer sono già stati presi).
///
/// Non fa nulla se nessuna variabile di diagnosi è impostata — cioè sempre, in produzione.
pub fn su_inizio_pagina(webview: &tauri::Webview) {
    let regola = std::env::var(CSS).unwrap_or_default();
    let calm = std::env::var_os("REASONANCE_DIAG_CALM").is_some();
    let leggero = std::env::var_os("REASONANCE_DIAG_LEGGERO").is_some();
    if regola.trim().is_empty() && !calm && !leggero {
        return;
    }
    match webview.eval(&script_iniziale(&regola)) {
        Ok(()) => eprintln!(
            "[diagnosi] iniettato PRIMA del disegno{}{}",
            if calm { " · modalità tranquilla ACCESA" } else { "" },
            if regola.trim().is_empty() { String::new() } else { format!(" · CSS: {regola}") }
        ),
        Err(e) => eprintln!("[diagnosi] iniezione fallita: {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Il contratto che conta: una dimensione scritta male non deve diventare un default silenzioso
    /// che fa misurare per mezz'ora la finestra sbagliata.
    #[test]
    fn legge_le_dimensioni_e_rifiuta_la_spazzatura() {
        assert_eq!(leggi_dimensione("800x600"), Some((800.0, 600.0)));
        assert_eq!(leggi_dimensione("1280X800"), Some((1280.0, 800.0)));
        assert_eq!(leggi_dimensione(" 1920 x 1080 "), Some((1920.0, 1080.0)));

        assert_eq!(leggi_dimensione("800"), None, "manca l'altezza");
        assert_eq!(leggi_dimensione("800x"), None, "altezza vuota");
        assert_eq!(leggi_dimensione("0x600"), None, "una finestra larga zero non esiste");
        assert_eq!(leggi_dimensione("-800x600"), None, "né una larga meno di zero");
        assert_eq!(leggi_dimensione("grande"), None);
    }
}
