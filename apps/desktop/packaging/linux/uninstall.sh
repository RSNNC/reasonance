#!/usr/bin/env sh
# Disinstalla Reasonance (livello utente).
rm -f "$HOME/.local/bin/reasonance"
rm -f "$HOME/.local/share/applications/com.reasonance.app.desktop"
rm -f "$HOME/.local/share/icons/hicolor/"*"/apps/com.reasonance.app.png"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
echo "✓ Reasonance disinstallata."
