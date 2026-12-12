[English](README.md)

# Reasonance

Reasonance è un’app per il computer che permette di lavorare con l’AI senza aprire un terminale. Anche chi non ne ha mai usato uno può descrivere un compito con parole proprie. Mentre l’AI lavora sui file di una cartella, si vede nascere un sito, un documento o un’app.

Reasonance si collega alle AI da terminale (Claude Code, Codex, Antigravity, opencode, Qwen Code e Qoder) e ai fornitori tramite chiavi API. Chi usa l’app accede con gli abbonamenti o le chiavi che ha già. Reasonance non fa da intermediario. I file restano sul computer; ciò che l’AI legge va al suo fornitore.

L’interfaccia permette di navigare con la tastiera, usare un lettore di schermo e lavorare con testo grande o in finestre strette.

## Lavorare con Reasonance

- Al primo avvio Reasonance cerca le AI installate. Si possono collegare dall’app e aggiungere più account di Claude e Codex.
- Si può scrivere o dettare una richiesta e ascoltare la risposta.
- Si scelgono la cartella di lavoro, l’AI e il modello.
- Reasonance spiega in parole semplici cosa sta facendo l’AI. Chi usa l’app può fermarla in qualsiasi momento.
- L’anteprima mostra il risultato in tempo reale. Dentro l’app si possono aprire i siti locali e consultare file e documenti del progetto.
- A fine lavoro si vedono i file cambiati e si può tornare allo stato precedente a un messaggio.
- I messaggi di errore spiegano cosa è successo e come procedere. I dettagli sul ragionamento e sugli strumenti usati sono disponibili a richiesta.
- L’interfaccia è disponibile in italiano e in inglese.

## Scaricare Reasonance

L’ultima versione è [Reasonance 2.1.0](https://github.com/RSNNC/reasonance-build/releases/latest).

- **Linux** — È disponibile un archivio `tar.gz` per x86_64, da Ubuntu 22.04 o Debian 12 in su, con webkit2gtk-4.1 di sistema. Su Arch Linux si può installare il pacchetto AUR `reasonance-bin`.
- **Windows** — L’installatore è `Reasonance_<versione>_x64-setup.exe`. Al momento è senza firma. Se Windows SmartScreen mostra un avviso, selezionare **Ulteriori informazioni**, poi **Esegui comunque**.
- **macOS** — La versione per macOS non c'è ancora.

Reasonance si aggiorna da sola quando esce una nuova versione; il pacchetto AUR lo aggiorna pacman. Per usarla serve almeno una delle AI da terminale indicate oppure una chiave API di un fornitore.

## Sviluppo

Il monorepo pnpm richiede Node 24 e pnpm 12. Per l’app nativa servono anche Rust stabile e le [dipendenze di sistema di Tauri 2](https://v2.tauri.app/start/prerequisites/).

```sh
pnpm install
pnpm -C apps/desktop dev          # Interfaccia nel browser con un modello finto. Non servono Rust né un account.
pnpm -C apps/desktop tauri dev    # App nativa
pnpm test && pnpm lint            # Test e controlli di lint
```

- `apps/desktop` contiene l’app Tauri 2, scritta con Rust, SvelteKit, Svelte 5 e TypeScript.
- `packages/` contiene i contratti e le funzioni di utilità condivisi in `transport-contract`, `addon-contract`, `a11y` e `shared`.
- `tools/` contiene gli script di prova e misura.

Il progetto usa Vitest e Playwright, con WebdriverIO per i test sull’app vera.

## Contribuire

Le issue del repository raccolgono segnalazioni e proposte. Le pull request sono benvenute. Per ognuna va inclusa la dichiarazione di contributo «model assent» di [NOTICE](NOTICE) nella descrizione o nel messaggio del commit.

## Licenza

Reasonance è distribuito con la SANSEVIERIA Fair License 1.0. Il file [LICENSE](LICENSE) riporta il testo completo e [NOTICE](NOTICE) le condizioni di questa release.

Davide Briani è l’ideatore e lo Steward. Copyright © 2026 Davide Briani.

Le componenti di terze parti, tra cui le dipendenze, i caratteri DM Sans e Azeret Mono e PDF.js, mantengono le proprie licenze, elencate in [NOTICE](NOTICE).
