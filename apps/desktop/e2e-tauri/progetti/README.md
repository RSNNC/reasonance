# Progetti tipici della giornata tipo (#426)

Le cartelle che una persona apre con Reasonance, come le ha sul suo computer: nessun file di prova dentro, nessuna
preparazione. `senza-account.mjs` ne fa una copia fresca a ogni giro e lancia l'app **dentro** la copia
(`cd sito-statico && reasonance .`, la cwd del processo è il progetto), come fa una persona dal terminale.

- `sito-statico/`: un sito di tre file (HTML e CSS), il caso più comune di chi chiede «fammi vedere la pagina».
  La parola `GIORNATA-TIPO-SITO` nella pagina dice alla prova che l'anteprima mostra il sito del progetto e non altro.
- `bottega-npm/`: un progetto con `package.json` e lo script `dev` che accende il suo server, come uno fatto con Vite (qui
  il server è `python3 -u -m http.server`, così non servono pacchetti da scaricare; `-u` perché scriva subito l'indirizzo,
  come Vite: l'app lo aspetta nell'output). Col sito spento l'anteprima propone
  «Avvia il progetto» con `npm run dev`. La parola `GIORNATA-TIPO-NPM` dice che si vede il sito del progetto.
