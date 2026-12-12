#!/bin/bash
# #274 su un Windows, senza un PC Windows: compila `prova-cwd-274` per `x86_64-pc-windows-gnu` e la lancia con wine in un prefisso
# privato (nessuna finestra: DISPLAY e WAYLAND_DISPLAY tolti). Dice quando manca un pezzo (esce con 3).
#
#   tools/windows-wine/prova-274.sh [cartella di lavoro]      (di serie una cartella nuova in $TMPDIR)
#
# Serve: `wine`, `x86_64-w64-mingw32-gcc`, e il target di Rust (`rustup target add x86_64-pc-windows-gnu`).
set -eu
QUI=$(cd "$(dirname "$0")" && pwd)
for c in wine x86_64-w64-mingw32-gcc cargo; do
	command -v "$c" > /dev/null || { echo "Manca $c" >&2; exit 3; }
done
rustup target list --installed 2> /dev/null | grep -q '^x86_64-pc-windows-gnu$' || { echo "Manca il target: rustup target add x86_64-pc-windows-gnu" >&2; exit 3; }
O=${1:-$(mktemp -d "${TMPDIR:-/tmp}/prova-274-XXXX")}
mkdir -p "$O"
export CARGO_TARGET_DIR="$O/target" CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc
cargo build --release --locked --target x86_64-pc-windows-gnu --manifest-path "$QUI/prova-cwd-274/Cargo.toml"
unset DISPLAY WAYLAND_DISPLAY
export WINEPREFIX="$O/prefisso" WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=" WINEARCH=win64
echo "wine in $O"
exec timeout 180 wine "$O/target/x86_64-pc-windows-gnu/release/prova-cwd-274.exe"
