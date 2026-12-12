#!/bin/bash
# Rimette le librerie di sistema che mancano a un contenitore di sviluppo Arch dopo un riavvio, SENZA sudo (#393).
#
# Il contenitore riparte dall'immagine: la casa e /workspace restano, ma i pacchetti no. Sintomi: `cargo test` non linka
# (`-lspeechd`, `libwebkit2gtk-4.1`), il WebKit di Playwright non parte (libgstreamer), l'app vera non trova i suoi
# processi in /usr/lib/webkit2gtk-4.1. Con `sudo pacman -S` si risolve in un colpo; dove `sudo` non c'è (e non si usa),
# questo script scarica dal mirror di Arch gli stessi pacchetti (solo lettura, senza root) e li apre in una cartella della casa.
#
# Che cosa fa:
#   1. `pacman -Sp`: gli indirizzi dei pacchetti che mancano, con le loro dipendenze (non installa niente);
#   2. li scarica in <radice>/pkg e li apre in <radice>/root;
#   3. riscrive i file `.pc` col prefisso nuovo in <radice>/root/pc (così `pkg-config` li trova).
#
# Poi, nel terminale in cui si lavora (la stessa riga serve per `cargo test`, `pnpm build:debug`, `tauri build`):
#   R=$HOME/.local/arch-utente/root
#   export PKG_CONFIG_PATH=$R/pc LIBRARY_PATH=$R/usr/lib LD_LIBRARY_PATH=$R/usr/lib
# E per l'app vera (WebKit cerca i suoi processi in /usr/lib/webkit2gtk-4.1, che qui non c'è):
#   REASONANCE_WEBKIT_UTENTE=$R apps/desktop/e2e-tauri/anteprime-vere.sh   (e notifiche-vere.sh)
# che li mette lì dentro uno spazio dei nomi senza root con la propria identità (`unshare -Um --map-current-user --keep-caps`,
# `apps/desktop/e2e-tauri/webkit-nello-spazio.sh`: un livello overlayfs sovrapposto a /usr/lib, scrivibile nella casa).
#
# Uso:   tools/librerie-senza-sudo.sh [radice]       (di serie ~/.local/arch-utente, o $REASONANCE_ARCH_RADICE)
# Con `--solo-elenco` stampa gli indirizzi e basta. Serve la rete (il mirror), `pacman` (solo per leggere), `curl`, `bsdtar`.
# Se un indirizzo risponde 404 (il catalogo locale di pacman è quello dell'immagine, i mirror tengono solo l'ultima versione)
# lo script cerca nell'indice del mirror la versione che c'è adesso e prende quella.
set -eu

SOLO_ELENCO=0
[ "${1:-}" = "--solo-elenco" ] && { SOLO_ELENCO=1; shift; }
RADICE=${1:-${REASONANCE_ARCH_RADICE:-$HOME/.local/arch-utente}}

# Ciò che serve a compilare e a far girare l'app (HANDOFF §4): WebKit e GTK, la voce, i suoni, le icone della barra;
# `gnome-keyring` è il portachiavi delle prove delle chiavi API (`chiave-api.e2e.js`, acceso con una cartella sua);
# `webkitgtk-6.0` porta il `WebKitWebDriver` dello stesso WebKit dell'app (Arch non distribuisce quello di `webkit2gtk-4.1`).
PACCHETTI="webkit2gtk-4.1 webkitgtk-6.0 speech-dispatcher gst-plugins-good gst-plugins-base librsvg libayatana-appindicator xdotool gtk4 flite libbacktrace gnome-keyring"
# Per le prove con Chromium e il WebKit di Playwright servono anche queste (le Ubuntu per ICU 74 e libxml2: HANDOFF §4).
EXTRA=${REASONANCE_ARCH_EXTRA:-}

for c in pacman curl bsdtar; do
	command -v "$c" > /dev/null || { echo "manca $c" >&2; exit 3; }
done

# 1. gli indirizzi: i pacchetti non installati, con le dipendenze. `--needed` salta ciò che c'è già.
ELENCO=$(pacman -Sp --needed --noconfirm $PACCHETTI $EXTRA 2> /dev/null | grep -E '^https?://' || true)
if [ -z "$ELENCO" ]; then
	echo "pacman non ha indirizzi da dare: o c'è già tutto, o il catalogo locale non si legge (pacman -Sp $PACCHETTI)." >&2
	exit 0
fi
if [ "$SOLO_ELENCO" = 1 ]; then echo "$ELENCO"; exit 0; fi

mkdir -p "$RADICE/pkg" "$RADICE/root"
echo "$ELENCO" > "$RADICE/urls.txt"
echo "$(echo "$ELENCO" | wc -l) pacchetti in $RADICE"

# Il catalogo locale di pacman è quello dell'immagine: i mirror tengono solo l'ultima versione di ogni pacchetto, e un
# indirizzo vecchio dà 404. Allora si cerca nell'indice del mirror la versione che c'è adesso (la più alta con lo stesso nome).
pacchetto_nuovo() {
	local base nome
	base=$(dirname "$1")
	nome=$(basename "$1")
	nome=${nome%-*-*-*} # toglie «versione-revisione-architettura»
	curl -fsSL "$base/" | grep -oE "href=\"${nome}-[0-9][^\"]*-x86_64\.pkg\.tar\.zst\"" | sed -e 's/href="//' -e 's/"//' | sort -V | tail -1
}

# 2. scarica (quelli che non ci sono già) e apri
echo "$ELENCO" | while read -r url; do
	f="$RADICE/pkg/$(basename "${url//%3A/:}")"
	if [ ! -s "$f" ]; then
		if ! curl -fsSL --retry 3 -o "$f.part" "$url" 2> /dev/null; then
			rm -f "$f.part"
			nuovo=$(pacchetto_nuovo "$url" || true)
			[ -n "$nuovo" ] || { echo "non riesco a scaricare $url, e il mirror non ne ha una versione nuova" >&2; exit 1; }
			echo "  $(basename "$url") non c'è più: prendo $nuovo"
			url="$(dirname "$url")/$nuovo"
			f="$RADICE/pkg/$(basename "${url//%3A/:}")"
			curl -fsSL --retry 3 -o "$f.part" "$url" || { echo "non riesco a scaricare $url" >&2; rm -f "$f.part"; exit 1; }
		fi
		mv "$f.part" "$f"
	fi
	bsdtar -xf "$f" -C "$RADICE/root" --exclude='.PKGINFO' --exclude='.MTREE' --exclude='.BUILDINFO' --exclude='.INSTALL' --exclude='.CHANGELOG'
done

# 3. i `.pc` col prefisso nuovo: i pacchetti dicono /usr, noi stiamo in $RADICE/root/usr
mkdir -p "$RADICE/root/pc"
R="$RADICE/root"
for d in "$R/usr/lib/pkgconfig" "$R/usr/share/pkgconfig"; do
	[ -d "$d" ] || continue
	for pc in "$d"/*.pc; do
		sed -e "s|=/usr|=$R/usr|g" -e "s|-I/usr|-I$R/usr|g" -e "s|-L/usr|-L$R/usr|g" "$pc" > "$R/pc/$(basename "$pc")"
	done
done
echo "fatto. Nel terminale: export PKG_CONFIG_PATH=$R/pc LIBRARY_PATH=$R/usr/lib LD_LIBRARY_PATH=$R/usr/lib"
