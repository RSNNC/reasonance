#!/bin/bash
# Rimette senza `sudo` i pezzi audio che la prova del microfono virtuale vuole (#385), in una cartella della casa che resta dopo un
# riavvio del contenitore (i pacchetti di sistema no: HANDOFF §4). Sono quattro pacchetti di Arch, senza le loro dipendenze:
#   wireplumber + libwireplumber   il gestore di sessione di PipeWire: collega l'app alla sorgente predefinita
#   pipewire-pulse                 il modulo Pulse di PipeWire: il server audio come lo vede un'app in vibedrive (#427)
#   pipewire-audio                 `pw-cat` (suona e registra) e il plugin ALSA di PipeWire (`libasound_module_pcm_pipewire.so`):
#                                  cpal, che nell'app apre il dispositivo «default» di ALSA, arriva così a PipeWire
# `pipewire`, `libpipewire` e `alsa-lib` ci sono già nel contenitore (il server privato parte dal `pipewire` di sistema). Non si
# installa niente e non si tocca il server audio di chi lancia: si scarica dal mirror di Arch e si apre in una cartella.
#
#   tools/audio-senza-sudo.sh              # mette ciò che manca in ~/.local/arch-utente/audio (o $REASONANCE_AUDIO_RADICE)
#   tools/audio-senza-sudo.sh --controlla  # dice se c'è tutto (uscita 0) o che cosa manca (uscita 3), senza scaricare
#
# Lo stesso criterio di `tools/librerie-senza-sudo.sh`: gli indirizzi li dà `pacman -Sp` (solo lettura); un 404 (il catalogo
# locale è quello dell'immagine, il mirror tiene l'ultima versione) si risolve cercando nell'indice del mirror la versione di adesso.
set -eu
QUI=$(cd "$(dirname "$0")" && pwd)
RADICE=${REASONANCE_AUDIO_RADICE:-$HOME/.local/arch-utente/audio}
PACCHETTI="wireplumber libwireplumber pipewire-audio pipewire-pulse"

if [ "${1:-}" = "--controlla" ]; then
	REASONANCE_AUDIO_COME_VIBEDRIVE=1 exec "$QUI/../apps/desktop/e2e-tauri/microfono-virtuale/audio-privato.sh" controlla
fi
# già tutto, nel sistema o nella radice: niente da scaricare
if REASONANCE_AUDIO_COME_VIBEDRIVE=1 "$QUI/../apps/desktop/e2e-tauri/microfono-virtuale/audio-privato.sh" controlla > /dev/null 2>&1; then
	echo "c'è già tutto: niente da scaricare"
	exit 0
fi
for c in pacman curl bsdtar; do
	command -v "$c" > /dev/null || { echo "manca $c" >&2; exit 3; }
done

# `--nodeps --nodeps`: solo i pacchetti nominati, senza le loro dipendenze (le librerie di sistema bastano: `ldd` non ne trova di mancanti)
ELENCO=$(pacman -Sp --nodeps --nodeps --noconfirm $PACCHETTI 2> /dev/null | grep -E '^https?://' || true)
[ -n "$ELENCO" ] || { echo "pacman non ha dato indirizzi (pacman -Sp $PACCHETTI): il catalogo locale non si legge" >&2; exit 3; }
mkdir -p "$RADICE/pkg" "$RADICE/usr"

pacchetto_nuovo() {
	local base nome
	base=$(dirname "$1")
	nome=$(basename "$1")
	nome=${nome%-*-*-*} # toglie «versione-revisione-architettura»
	curl -fsSL "$base/" | grep -oE "href=\"${nome}-[0-9][^\"]*-x86_64\.pkg\.tar\.zst\"" | sed -e 's/href="//' -e 's/"//' | sort -V | tail -1
}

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
	bsdtar -xf "$f" -C "$RADICE" --exclude='.PKGINFO' --exclude='.MTREE' --exclude='.BUILDINFO' --exclude='.INSTALL' --exclude='.CHANGELOG'
done
echo "fatto, in $RADICE. Controllo:"
REASONANCE_AUDIO_COME_VIBEDRIVE=1 exec "$QUI/../apps/desktop/e2e-tauri/microfono-virtuale/audio-privato.sh" controlla
