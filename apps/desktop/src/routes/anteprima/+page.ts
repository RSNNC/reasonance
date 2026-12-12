// `trailingSlash: 'always'` → il build produce `anteprima/index.html` invece di `anteprima.html`.
// Serve perché il protocollo asset di Tauri risolve i path dell'app come CARTELLE: con
// `/anteprima` cercherebbe un file senza estensione e la finestra staccata si aprirebbe bianca.
// Con `/anteprima/` trova `anteprima/index.html` senza ambiguità.
export const trailingSlash = 'always';
