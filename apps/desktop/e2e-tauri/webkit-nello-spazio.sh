#!/bin/bash
# Dentro `unshare -Um --map-current-user --keep-caps` (uno spazio dei nomi senza root, dove si resta la stessa persona): mette i processi ausiliari di WebKit dove WebKit li cerca,
# `/usr/lib/webkit2gtk-4.1`, quando il sistema non li ha. Un livello sovrapposto (overlayfs) su `/usr/lib` con un
# collegamento alla cartella dell'utente (`$REASONANCE_WEBKIT_UTENTE/usr/lib/webkit2gtk-4.1`); poi lancia il resto.
# Il livello scrivibile sta nella casa, non in /tmp (su /tmp l'overlay lo rifiuta: «not supported as upperdir»).
# Solo per i contenitori di sviluppo senza i pacchetti di sistema; su un computer normale non serve (HANDOFF §4).
set -eu
RADICE=${REASONANCE_WEBKIT_UTENTE:?serve REASONANCE_WEBKIT_UTENTE}
BASE="$HOME/.local/reasonance-webkit-ovl"
mkdir -p "$BASE"
U=$(mktemp -d -p "$BASE" s-XXXXXX)
mkdir -p "$U/up" "$U/work"
ln -s "$RADICE/usr/lib/webkit2gtk-4.1" "$U/up/webkit2gtk-4.1"
mount -t overlay overlay -o "lowerdir=/usr/lib,upperdir=$U/up,workdir=$U/work,userxattr" /usr/lib
exec "$@"
