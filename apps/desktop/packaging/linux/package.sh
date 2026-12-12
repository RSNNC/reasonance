#!/usr/bin/env bash
# Assembla il pacchetto Linux distribuibile a partire da un binario già compilato.
# Uso: package.sh <versione> <percorso-binario> [dir-output]
# Produce in <dir-output> (default: ./dist):
#   - reasonance-<versione>-linux-x86_64.tar.gz  (binario + install/uninstall + LEGGIMI + icone + licenze: Reasonance e caratteri)
#   - reasonance                                 (binario nudo, target dell'auto-updater)
set -euo pipefail

VERSION="${1:?serve la versione, es: 0.0.1}"
BIN="${2:?serve il percorso del binario compilato}"
OUT="${3:-dist}"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ICONS_SRC="$HERE/../../src-tauri/icons"
# I caratteri del design system (DM Sans, Azeret Mono) sono dentro il binario; la loro licenza (SIL OFL 1.1) vuole il
# testo accanto: va nel pacchetto, in licenze/ (porting, PIANO §2.6)
CARATTERI_SRC="$HERE/../../src/lib/aspetto/caratteri"
# La licenza di Reasonance (SANSEVIERIA Fair License 1.0) e l'avviso della release, dalla radice della repo: in licenze/
RADICE="$HERE/../../../.."

NAME="reasonance-${VERSION}-linux-x86_64"
STAGE="$(mktemp -d)/$NAME"
mkdir -p "$STAGE/icons" "$STAGE/licenze"

install -m 755 "$BIN" "$STAGE/reasonance"
install -m 755 "$HERE/install.sh" "$STAGE/install.sh"
install -m 755 "$HERE/uninstall.sh" "$STAGE/uninstall.sh"
sed "s/__VERSION__/${VERSION}/g" "$HERE/LEGGIMI.txt" > "$STAGE/LEGGIMI.txt"
for sz in 32x32 64x64 128x128; do
  install -m 644 "$ICONS_SRC/${sz}.png" "$STAGE/icons/${sz}.png"
done
for ofl in "$CARATTERI_SRC"/OFL-*.txt; do
  install -m 644 "$ofl" "$STAGE/licenze/$(basename "$ofl")"
done
install -m 644 "$RADICE/LICENSE" "$STAGE/licenze/LICENSE"
install -m 644 "$RADICE/NOTICE" "$STAGE/licenze/NOTICE"

mkdir -p "$OUT"
OUT_ABS="$(cd "$OUT" && pwd)"
tar -czf "$OUT_ABS/${NAME}.tar.gz" -C "$(dirname "$STAGE")" "$NAME"
install -m 755 "$BIN" "$OUT_ABS/reasonance"
rm -rf "$(dirname "$STAGE")"

echo "✓ pacchetto: $OUT_ABS/${NAME}.tar.gz"
echo "✓ binario nudo (updater): $OUT_ABS/reasonance"
