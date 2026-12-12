#!/bin/bash
# Rimette nella casa le CLI che le prove dell'app vera vogliono e che l'immagine del contenitore non ha: Antigravity (`agy`),
# Qwen Code (`qwen`) e opencode (#405). Senza `sudo`, senza account, nella stessa cartella di `claude` e `codex` (`~/.local/bin`):
# la casa resta dopo un riavvio del contenitore, i pacchetti di sistema no (HANDOFF §4).
#
#   tools/cli-per-le-prove.sh            # mette quelle che mancano
#   tools/cli-per-le-prove.sh --forza    # le rimette tutte, all'ultima versione
#   tools/cli-per-le-prove.sh --controlla  # dice quali ci sono e quali no; esce 1 se ne manca una
#
# Che cosa NON fa: nessun login, nessuna chiave. Le prove le fanno parlare con i finti server (`finto-modello.mjs`,
# `finto-gemini.mjs`) dentro una casa di prova, e le CLI partono sempre col loro flag di autonomia (CLAUDE.md).
#
# - Qwen e opencode: `npm i -g --prefix ~/.local`. npm 12 blocca i `postinstall`: senza `--allow-scripts=opencode-ai`
#   `opencode --version` dice «postinstall script was not run».
# - agy: le tre mosse dello script ufficiale (`antigravity.google/cli/install.sh`) fatte a mano, perché quello finisce con
#   `agy install` («Configuring shell environment») e toccherebbe i profili della shell: il manifesto dà versione, indirizzo e
#   SHA-512; si scarica, si verifica, si estrae `antigravity` e lo si copia come `agy`.
set -eu

PREFISSO=${REASONANCE_CLI_PREFISSO:-$HOME/.local}
MANIFESTO=${REASONANCE_AGY_MANIFESTO:-https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/linux_amd64.json}
FORZA=0
SOLO_CONTROLLO=0
for a in "$@"; do
	case "$a" in
		--forza) FORZA=1 ;;
		--controlla) SOLO_CONTROLLO=1 ;;
		*) echo "argomento sconosciuto: $a" >&2; exit 2 ;;
	esac
done

c_ce() { [ -x "$PREFISSO/bin/$1" ] && "$PREFISSO/bin/$1" --version > /dev/null 2>&1; }

mancano=""
for b in agy qwen opencode; do
	if c_ce "$b"; then echo "✓ $b $("$PREFISSO/bin/$b" --version 2> /dev/null | head -1)"; else echo "✗ $b non c'è"; mancano="$mancano $b"; fi
done
if [ "$SOLO_CONTROLLO" = 1 ]; then
	[ -z "$mancano" ] && exit 0
	exit 1
fi
[ "$FORZA" = 1 ] && mancano=" agy qwen opencode"
[ -n "$mancano" ] || { echo "ci sono tutte"; exit 0; }

for c in curl tar sha512sum npm; do
	command -v "$c" > /dev/null || { echo "manca $c" >&2; exit 3; }
done
mkdir -p "$PREFISSO/bin"

npm_da_mettere=""
case "$mancano" in *qwen*) npm_da_mettere="$npm_da_mettere @qwen-code/qwen-code" ;; esac
case "$mancano" in *opencode*) npm_da_mettere="$npm_da_mettere opencode-ai" ;; esac
if [ -n "$npm_da_mettere" ]; then
	echo "▶ npm i -g --prefix $PREFISSO$npm_da_mettere"
	# shellcheck disable=SC2086
	npm i -g --prefix "$PREFISSO" --allow-scripts=opencode-ai $npm_da_mettere
fi

case "$mancano" in
	*agy*)
		O=$(mktemp -d "${TMPDIR:-/tmp}/reasonance-agy-XXXX")
		echo "▶ agy: manifesto $MANIFESTO"
		curl -fsSL "$MANIFESTO" -o "$O/manifesto.json"
		URL=$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).url)' "$O/manifesto.json")
		SHA=$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).sha512)' "$O/manifesto.json")
		curl -fsSL "$URL" -o "$O/agy.tar.gz"
		echo "$SHA  $O/agy.tar.gz" | sha512sum -c -
		mkdir "$O/estratto"
		tar -xzf "$O/agy.tar.gz" -C "$O/estratto"
		BIN=$(find "$O/estratto" -type f -name antigravity | head -1)
		[ -n "$BIN" ] || { echo "nel pacchetto di agy non c'è «antigravity»" >&2; exit 4; }
		install -m 0755 "$BIN" "$PREFISSO/bin/agy"
		echo "(scaricato in $O, si può togliere)"
		;;
esac

echo "—"
"$0" --controlla
