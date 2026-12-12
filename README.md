[Italiano](README.it.md)

# Reasonance

Reasonance is a desktop app for working with AI without opening a terminal. You can describe a task in your own words. The AI works on files in a folder on your computer, and you can watch a site, document or app take shape.

Reasonance connects to command-line tools (Claude Code, Codex, Antigravity, opencode, Qwen Code and Qoder) and to AI providers through API keys. You use your existing subscriptions or keys directly, without Reasonance acting as an intermediary. Files stay on your computer; what the AI reads goes to its provider.

The interface supports keyboard navigation, screen readers, large text and narrow windows.

## Working with Reasonance

- On first launch, Reasonance looks for installed AI tools. You can connect them in the app, including multiple Claude Code and Codex accounts.
- Type or dictate a request and listen to the response.
- Choose the working folder, AI and model.
- Follow the AI’s work in plain language and stop it at any point.
- Watch a live preview, open local sites inside the app and browse project files and documents.
- See which files changed and restore the project to its state before a particular message.
- Read what went wrong and what to do next. Open technical details about reasoning and tool use when needed.
- Use the interface in English or Italian.

## Download

The latest version is [Reasonance 2.1.0](https://github.com/RSNNC/reasonance-build/releases/latest).

- **Linux** — An x86_64 `tar.gz` archive and a bare binary are available. They need Ubuntu 22.04, Debian 12 or later, with webkit2gtk-4.1 installed. Arch Linux users can install the `reasonance-bin` package from the AUR.
- **Windows** — The installer is `Reasonance_<version>_x64-setup.exe`. It is currently unsigned. If Windows SmartScreen shows a warning, select **More info**, then **Run anyway**.
- **macOS** — There is no macOS build.

Reasonance updates itself when a new version comes out; pacman updates AUR installs. To use Reasonance, install one of the supported command-line tools or supply a provider API key.

## Development

The pnpm monorepo requires Node 24 and pnpm 12. The native app also requires stable Rust and the [Tauri 2 system dependencies](https://v2.tauri.app/start/prerequisites/).

```sh
pnpm install
pnpm -C apps/desktop dev          # Browser UI with a mock model. No Rust or account required.
pnpm -C apps/desktop tauri dev    # Native app
pnpm test && pnpm lint            # Tests and lint checks
```

- `apps/desktop` contains the Tauri 2 app, built with Rust, SvelteKit, Svelte 5 and TypeScript.
- `packages/` contains shared contracts and helpers in `transport-contract`, `addon-contract`, `a11y` and `shared`.
- `tools/` contains test and measurement scripts.

The project uses Vitest and Playwright, with WebdriverIO for tests on the actual app.

## Contributing

Open an issue in this repository to report a bug or propose a change. Pull requests are welcome. Include the “model assent” statement from [NOTICE](NOTICE) in each pull request description or commit message.

## License

Reasonance is distributed under the SANSEVIERIA Fair License 1.0. See [LICENSE](LICENSE) for the full text and [NOTICE](NOTICE) for the terms of this release.

Davide Briani is the creator and Steward. Copyright © 2026 Davide Briani.

Third-party components, including dependencies, the DM Sans and Azeret Mono fonts, and PDF.js, retain their own licenses, listed in [NOTICE](NOTICE).
