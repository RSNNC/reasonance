//! Gli **occhi** dell'agente (#249, fetta 2): cattura NATIVA della webview, così il modello *vede*
//! il rendering vero del motore per giudicare UI/UX — non una ricostruzione del DOM (SnapDOM), che
//! gli mostrerebbe un'immagine che nessun utente vedrà mai.
//!
//! ## Perché nativo e non SnapDOM
//! SnapDOM ridisegna il DOM in un canvas: veloce, ma è un'*interpretazione*. Per un giudizio
//! ESTETICO (sovrapposizioni, spaziature, contrasto) serve ciò che WebKit ha davvero dipinto.
//! Lo spike (#249) l'ha verificato: la cattura di `webkit_web_view_get_snapshot` su Wayland aggira
//! il compositore e rende fedelmente gradienti, blur, ombre — e rilette dal modello, la
//! sovrapposizione di un bottone e un testo illeggibile SI riconoscono.
//!
//! ## Cosa cattura
//! L'anteprima è un `<iframe>` DENTRO la webview principale (non una webview nativa a sé — quella
//! su Linux non si posiziona, Tauri #10420). Quindi si cattura la webview intera e si **ritaglia**
//! sul riquadro dell'iframe, che il frontend misura con `getBoundingClientRect`.
//!
//! ## Cosa è testabile qui e cosa no
//! La matematica di ritaglio/ridimensionamento è **pura** e testata sotto. La cattura GTK gira solo
//! con un display vero (lo spike l'ha già dimostrata): l'integrazione end-to-end nell'app è
//! **headed-deferred**, come lo era l'anteprima B2.

use serde::Deserialize;

/// Riquadro dell'iframe come lo misura il frontend: in pixel CSS, più il fattore di scala del
/// display (`devicePixelRatio`). Su un display retina la cattura esce a `dpr×` la dimensione CSS.
///
/// Il ritaglio e il ridimensionamento che lo usano (`ritaglio_in_px`, `misura_ridotta`) esistono solo dove esiste la cattura:
/// su Linux. Su Windows e macOS `pilot_capture` dice «non ancora» e il riquadro non si legge (#269: erano otto avvisi di
/// «codice mai usato» nella build di Windows, non un ritaglio che manca: su Linux il PNG esce ritagliato,
/// `e2e-tauri/specs/cattura-anteprima.e2e.js`).
#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub struct RiquadroCss {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// `window.devicePixelRatio` (1 = normale, 2 = retina/HiDPI).
    pub dpr: f64,
}

/// Un rettangolo in pixel del dispositivo (quelli della cattura), già validato.
#[derive(Debug, Clone, PartialEq)]
#[cfg(any(target_os = "linux", test))]
pub struct RiquadroPx {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// Traduce il riquadro CSS dell'iframe in pixel del dispositivo, **clampato** ai limiti reali della
/// cattura. Il clamp non è cosmetico: se l'iframe è parzialmente fuori dalla viewport, o se la scala
/// dichiarata non combacia con la cattura, senza clamp si leggerebbe fuori dai bordi (crash o
/// immagine sporca). Ritorna `None` se non resta niente da ritagliare (riquadro tutto fuori).
#[cfg(any(target_os = "linux", test))]
pub fn ritaglio_in_px(r: &RiquadroCss, cattura_w: i32, cattura_h: i32) -> Option<RiquadroPx> {
    if cattura_w <= 0 || cattura_h <= 0 {
        return None;
    }
    let dpr = if r.dpr > 0.0 { r.dpr } else { 1.0 };
    // bordi in px del dispositivo, poi clamp a [0, cattura].
    let x0 = (r.x * dpr).round().clamp(0.0, cattura_w as f64) as i32;
    let y0 = (r.y * dpr).round().clamp(0.0, cattura_h as f64) as i32;
    let x1 = ((r.x + r.width) * dpr).round().clamp(0.0, cattura_w as f64) as i32;
    let y1 = ((r.y + r.height) * dpr).round().clamp(0.0, cattura_h as f64) as i32;
    let w = x1 - x0;
    let h = y1 - y0;
    if w <= 0 || h <= 0 {
        return None;
    }
    Some(RiquadroPx { x: x0, y: y0, w, h })
}

/// Dimensioni a cui ridurre l'immagine perché stia entro `lato_max` sul lato lungo, mantenendo le
/// proporzioni. I modelli multimodali ridimensionano comunque le immagini oltre una soglia (Claude
/// ~1568px): mandare più grande paga byte inutili e può peggiorare la leggibilità del testo. Se è
/// già dentro, non si tocca (non si INGRANDISCE mai: sarebbe pixel finti).
#[cfg(any(target_os = "linux", test))]
pub fn misura_ridotta(w: i32, h: i32, lato_max: i32) -> (i32, i32) {
    let lungo = w.max(h);
    if lungo <= lato_max || lungo <= 0 {
        return (w.max(1), h.max(1));
    }
    let scala = lato_max as f64 / lungo as f64;
    let nw = ((w as f64) * scala).round() as i32;
    let nh = ((h as f64) * scala).round() as i32;
    (nw.max(1), nh.max(1))
}

/// Soglia di default per il lato lungo (Claude taglia a 1568; teniamo quel valore).
#[cfg(any(target_os = "linux", test))]
pub const LATO_MAX: i32 = 1568;

// ── cattura GTK (solo Linux, verificata dallo spike; e2e nell'app = headed-deferred) ─────────────

#[cfg(target_os = "linux")]
mod nativo {
    use super::{misura_ridotta, ritaglio_in_px, RiquadroCss, LATO_MAX};
    use cairo::{Context, Filter, Format, ImageSurface};
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};

    /// Ritaglia e ridimensiona la superficie catturata, poi la codifica in PNG.
    /// Separata dalla callback per restare testabile e leggibile.
    fn elabora(
        src: &ImageSurface,
        riquadro: &RiquadroCss,
    ) -> Result<Vec<u8>, String> {
        let cattura_w = src.width();
        let cattura_h = src.height();
        let taglio = ritaglio_in_px(riquadro, cattura_w, cattura_h)
            .ok_or("the live preview frame is outside the captured area")?;

        // 1) ritaglio: nuova superficie della dimensione del riquadro, sorgente traslata.
        let ritagliata = ImageSurface::create(Format::ARgb32, taglio.w, taglio.h)
            .map_err(|e| format!("crop surface: {e}"))?;
        {
            let c = Context::new(&ritagliata).map_err(|e| e.to_string())?;
            c.set_source_surface(src, (-taglio.x) as f64, (-taglio.y) as f64)
                .map_err(|e| e.to_string())?;
            c.paint().map_err(|e| e.to_string())?;
        }

        // 2) ridimensionamento se serve.
        let (rw, rh) = misura_ridotta(taglio.w, taglio.h, LATO_MAX);
        let finale = if (rw, rh) != (taglio.w, taglio.h) {
            let scalata = ImageSurface::create(Format::ARgb32, rw, rh)
                .map_err(|e| format!("scale surface: {e}"))?;
            {
                let c = Context::new(&scalata).map_err(|e| e.to_string())?;
                c.scale(rw as f64 / taglio.w as f64, rh as f64 / taglio.h as f64);
                c.set_source_surface(&ritagliata, 0.0, 0.0)
                    .map_err(|e| e.to_string())?;
                c.source().set_filter(Filter::Good); // downscale decente per il testo
                c.paint().map_err(|e| e.to_string())?;
            }
            scalata
        } else {
            ritagliata
        };

        // 3) PNG.
        let mut png = Vec::new();
        finale
            .write_to_png(&mut png)
            .map_err(|e| format!("png encoding: {e}"))?;
        Ok(png)
    }

    /// Cattura la webview, ritaglia sull'iframe, ridimensiona → PNG. Bridge async: lo snapshot GTK
    /// risponde con una callback sul main loop; ne raccogliamo l'esito su un canale one-shot.
    pub async fn cattura(
        webview: &tauri::WebviewWindow,
        riquadro: RiquadroCss,
    ) -> Result<Vec<u8>, String> {
        let (tx, rx) = tokio::sync::oneshot::channel::<Result<Vec<u8>, String>>();
        webview
            .with_webview(move |pw| {
                let wv = pw.inner();
                wv.snapshot(
                    // `Visible`: ciò che l'utente vede ADESSO nel pannello. Il documento intero
                    // dell'iframe (scroll interno) è una raffinatezza da fetta 4.
                    SnapshotRegion::Visible,
                    SnapshotOptions::NONE,
                    None::<&gio::Cancellable>,
                    move |res| {
                        let esito = match res {
                            Ok(surface) => match ImageSurface::try_from(surface) {
                                Ok(img) => elabora(&img, &riquadro),
                                Err(_) => Err("the capture is not an image surface".into()),
                            },
                            Err(e) => Err(format!("snapshot failed: {e}")),
                        };
                        let _ = tx.send(esito);
                    },
                );
            })
            .map_err(|e| format!("native webview access: {e}"))?;
        rx.await
            .map_err(|_| "the capture did not answer".to_string())?
    }
}

/// Cattura l'anteprima e la restituisce come PNG base64 (senza prefisso `data:`).
///
/// Su Windows/macOS non è ancora implementata (fetta 4: WebView2 cattura solo il viewport, serve
/// scorri-cattura-ricuci) → errore onesto, non un'immagine finta.
#[tauri::command]
pub async fn pilot_capture(
    webview: tauri::WebviewWindow,
    riquadro: RiquadroCss,
) -> Result<String, String> {
    #[cfg(target_os = "linux")]
    {
        use base64::Engine;
        let png = nativo::cattura(&webview, riquadro).await?;
        Ok(base64::engine::general_purpose::STANDARD.encode(png))
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (webview, riquadro);
        Err("capturing the live preview is not supported on this system yet (#249 slice 4)".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn riq(x: f64, y: f64, w: f64, h: f64, dpr: f64) -> RiquadroCss {
        RiquadroCss { x, y, width: w, height: h, dpr }
    }

    #[test]
    fn ritaglio_normale_dpr1() {
        let r = ritaglio_in_px(&riq(10.0, 20.0, 300.0, 200.0, 1.0), 1000, 800).unwrap();
        assert_eq!(r, RiquadroPx { x: 10, y: 20, w: 300, h: 200 });
    }

    #[test]
    fn ritaglio_retina_raddoppia() {
        // Su HiDPI la cattura è a 2×: il riquadro CSS va moltiplicato per dpr.
        let r = ritaglio_in_px(&riq(10.0, 20.0, 300.0, 200.0, 2.0), 2000, 1600).unwrap();
        assert_eq!(r, RiquadroPx { x: 20, y: 40, w: 600, h: 400 });
    }

    #[test]
    fn ritaglio_clampato_ai_bordi() {
        // Iframe che sborda oltre il fondo della cattura: il ritaglio si ferma al bordo, non oltre.
        let r = ritaglio_in_px(&riq(0.0, 700.0, 400.0, 400.0, 1.0), 1000, 800).unwrap();
        assert_eq!(r, RiquadroPx { x: 0, y: 700, w: 400, h: 100 });
    }

    #[test]
    fn ritaglio_tutto_fuori_e_none() {
        assert!(ritaglio_in_px(&riq(2000.0, 0.0, 100.0, 100.0, 1.0), 1000, 800).is_none());
        // area nulla → niente da catturare
        assert!(ritaglio_in_px(&riq(10.0, 10.0, 0.0, 50.0, 1.0), 1000, 800).is_none());
        // cattura vuota (nessun display) → niente
        assert!(ritaglio_in_px(&riq(0.0, 0.0, 10.0, 10.0, 1.0), 0, 0).is_none());
    }

    #[test]
    fn ridotta_lascia_stare_se_gia_piccola() {
        assert_eq!(misura_ridotta(800, 600, 1568), (800, 600));
        assert_eq!(misura_ridotta(1568, 1000, 1568), (1568, 1000));
    }

    #[test]
    fn ridotta_scala_mantenendo_proporzioni() {
        // 1800×2960 (Wayland retina dello spike) → lato lungo a 1568.
        let (w, h) = misura_ridotta(1800, 2960, 1568);
        assert_eq!(h, 1568);
        assert_eq!(w, 954); // 1800 * 1568/2960 ≈ 953.4 → 954, proporzioni tenute
    }

    #[test]
    fn ridotta_mai_ingrandisce_e_mai_zero() {
        assert_eq!(misura_ridotta(100, 50, 1568), (100, 50)); // non si gonfia
        assert_eq!(misura_ridotta(0, 0, 1568), (1, 1)); // mai 0×0
    }
}
