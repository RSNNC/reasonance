#!/usr/bin/env sh
# Installa Reasonance a livello utente (niente root per l'app: binario in ~/.local/bin,
# icona + voce di menu in ~/.local/share). Le librerie di sistema, se mancano, vengono
# proposte in installazione col gestore pacchetti della distro (lì serve sudo).
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
BIN="$HOME/.local/bin"
APPS="$HOME/.local/share/applications"
ICONS="$HOME/.local/share/icons/hicolor"

# --- Output ordinato: colori solo se siamo su un terminale ---
if [ -t 1 ]; then
  B="$(printf '\033[1m')"; G="$(printf '\033[32m')"; Y="$(printf '\033[33m')"
  C="$(printf '\033[36m')"; R="$(printf '\033[0m')"
else
  B=""; G=""; Y=""; C=""; R=""
fi
say()  { printf '  %s\n' "$1"; }
ok()   { printf '  %s✓%s %s\n' "$G" "$R" "$1"; }
warn() { printf '  %s!%s %s\n' "$Y" "$R" "$1"; }
hr()   { printf '%s\n' "  ────────────────────────────────────────────"; }

printf '\n%s  Reasonance — installazione%s\n' "$B" "$R"
hr

# --- 1. Binario, icone, voce di menu ---
mkdir -p "$BIN" "$APPS"
install -m 755 "$DIR/reasonance" "$BIN/reasonance"
ok "Binario installato in $BIN/reasonance"

for sz in 32 64 128; do
  if [ -f "$DIR/icons/${sz}x${sz}.png" ]; then
    mkdir -p "$ICONS/${sz}x${sz}/apps"
    install -m 644 "$DIR/icons/${sz}x${sz}.png" "$ICONS/${sz}x${sz}/apps/com.reasonance.app.png"
  fi
done

cat > "$APPS/com.reasonance.app.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Reasonance
Comment=Interfaccia accessibile attorno alla Claude CLI
Exec=$BIN/reasonance
Icon=com.reasonance.app
Terminal=false
Categories=Development;Utility;
StartupWMClass=Reasonance
EOF
ok "Voce di menu e icone create"

command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" >/dev/null 2>&1 || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f "$ICONS" >/dev/null 2>&1 || true

# --- 2. Librerie di sistema: senza, l'app NON parte (il loader la chiude senza messaggio) ---
# Mappa libreria mancante → pacchetto, per il gestore della TUA distro (si mostra solo quello).
pkg_for() { # $1 = libreria, $2 = pm (pacman|apt|dnf)
  case "$2:$1" in
    pacman:libwebkit2gtk-4.1.so.0|pacman:libjavascriptcoregtk-4.1.so.0) echo "webkit2gtk-4.1" ;;
    pacman:libgtk-3.so.0)      echo "gtk3" ;;
    pacman:libsoup-3.0.so.0)   echo "libsoup3" ;;
    pacman:libasound.so.2)     echo "alsa-lib" ;;
    pacman:libspeechd.so.2)    echo "speech-dispatcher espeak-ng" ;;
    apt:libwebkit2gtk-4.1.so.0|apt:libjavascriptcoregtk-4.1.so.0) echo "libwebkit2gtk-4.1-0" ;;
    apt:libgtk-3.so.0)         echo "libgtk-3-0" ;;
    apt:libsoup-3.0.so.0)      echo "libsoup-3.0-0" ;;
    apt:libasound.so.2)        echo "libasound2" ;;
    apt:libspeechd.so.2)       echo "libspeechd2 espeak-ng" ;;
    dnf:libwebkit2gtk-4.1.so.0|dnf:libjavascriptcoregtk-4.1.so.0) echo "webkit2gtk4.1" ;;
    dnf:libgtk-3.so.0)         echo "gtk3" ;;
    dnf:libsoup-3.0.so.0)      echo "libsoup3" ;;
    dnf:libasound.so.2)        echo "alsa-lib" ;;
    dnf:libspeechd.so.2)       echo "speech-dispatcher espeak-ng" ;;
    pacman:gst-good)           echo "gst-plugins-good" ;;
    apt:gst-good)              echo "gstreamer1.0-plugins-good" ;;
    dnf:gst-good)              echo "gstreamer1-plugins-good" ;;
    *) echo "" ;;
  esac
}

# --- 3. I suoni: la webview suona attraverso GStreamer, e il pezzo che manda l'audio all'uscita
# (`autoaudiosink`) sta nei plugin «good». Senza, l'app parte ma i suoni di stato no («Failed to start
# the audio device»): per WebKitGTK è solo facoltativo, e su Arch/EndeavourOS può mancare (31/10/2026).
# Se non troviamo nessuna cartella di plugin (distro che li tiene altrove) non diciamo niente.
manca_gst_good() {
  trovate=""
  for d in /usr/lib/gstreamer-1.0 /usr/lib64/gstreamer-1.0 /usr/lib/x86_64-linux-gnu/gstreamer-1.0 \
           /usr/lib/aarch64-linux-gnu/gstreamer-1.0 /usr/local/lib/gstreamer-1.0 \
           "$HOME/.local/share/gstreamer-1.0/plugins"; do
    [ -d "$d" ] || continue
    trovate=1
    [ -f "$d/libgstautodetect.so" ] && return 1
  done
  [ -n "$trovate" ]
}

MISSING="$(ldd "$BIN/reasonance" 2>/dev/null | awk '/not found/ {print $1}' | sort -u)"
GST=""
if manca_gst_good; then GST="gst-good"; fi
if [ -z "$MISSING" ] && [ -z "$GST" ]; then
  ok "Librerie di sistema: tutte presenti"
  hr
  printf '  %sFatto!%s Cercala nel menu come «Reasonance», oppure: %s%s/reasonance%s\n\n' "$B" "$R" "$C" "$BIN" "$R"
else
  if [ -n "$MISSING" ]; then
    warn "Mancano librerie di sistema (senza, l'app non si avvia):"
    for lib in $MISSING; do say "    • $lib"; done
  else
    ok "Librerie di sistema: tutte presenti"
  fi
  if [ -n "$GST" ]; then
    warn "Manca GStreamer «plugins good»: l'app parte, ma i suoni di stato non si sentono."
  fi

  # Gestore pacchetti della distro
  PM=""; PKGS=""
  if command -v pacman >/dev/null 2>&1; then PM="pacman"; INSTALL="sudo pacman -S --needed"
  elif command -v apt >/dev/null 2>&1;   then PM="apt";    INSTALL="sudo apt install"
  elif command -v dnf >/dev/null 2>&1;   then PM="dnf";    INSTALL="sudo dnf install"
  fi
  if [ -n "$PM" ]; then
    for lib in $MISSING $GST; do PKGS="$PKGS $(pkg_for "$lib" "$PM")"; done
    PKGS="$(echo "$PKGS" | tr ' ' '\n' | sort -u | tr '\n' ' ' | sed 's/^ *//;s/ *$//')"
  fi

  if [ -n "$PKGS" ] && [ -t 0 ] && [ -t 1 ]; then
    printf '\n  Comando: %s%s %s%s\n' "$C" "$INSTALL" "$PKGS" "$R"
    printf '  %sInstallo ora le librerie mancanti? [S/n]%s ' "$B" "$R"
    read -r risposta
    case "$risposta" in
      [nN]*) warn "Saltato. Installa a mano col comando qui sopra, poi avvia Reasonance." ;;
      *)
        # shellcheck disable=SC2086
        if $INSTALL $PKGS; then
          if [ -z "$(ldd "$BIN/reasonance" 2>/dev/null | awk '/not found/')" ] && ! manca_gst_good; then
            ok "Librerie installate: ora è tutto a posto."
          else
            warn "Qualcosa manca ancora: riprova o segnala il problema."
          fi
        else
          warn "Installazione librerie non riuscita: riprova a mano col comando qui sopra."
        fi
        ;;
    esac
  elif [ -n "$PKGS" ]; then
    say ""
    say "Installale con: $INSTALL $PKGS"
  else
    say ""
    say "Installa i pacchetti che forniscono le librerie qui sopra col gestore della tua distro."
    if [ -n "$GST" ]; then
      say "Per i suoni: il pacchetto «plugins good» di GStreamer (gst-plugins-good)."
    fi
  fi
  hr
  printf '  Poi cercala nel menu come «Reasonance», oppure: %s%s/reasonance%s\n\n' "$C" "$BIN" "$R"
fi

case ":$PATH:" in
  *":$BIN:"*) ;;
  *) say "(Nota: $BIN non è nel PATH; usa il percorso completo o aggiungilo.)" ;;
esac
