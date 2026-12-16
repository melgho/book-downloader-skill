#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${BOOK_DOWNLOADER_REPO:-https://github.com/melgho/book-downloader-skill.git}"
SKILL_NAME="book-downloader"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Installing ${SKILL_NAME} skill..."
git clone --depth 1 --quiet "$REPO_URL" "$TMP_DIR/repo"
SRC="$TMP_DIR/repo/skills/${SKILL_NAME}"

INSTALLED=()

# Antigravity global skills
if [ -d "$HOME/.gemini/config" ] || [ "${1:-}" = "--all" ]; then
  mkdir -p "$HOME/.gemini/config/skills"
  rm -rf "$HOME/.gemini/config/skills/${SKILL_NAME}"
  cp -R "$SRC" "$HOME/.gemini/config/skills/${SKILL_NAME}"
  chmod +x "$HOME/.gemini/config/skills/${SKILL_NAME}/scripts/"*.mjs
  INSTALLED+=("$HOME/.gemini/config/skills/${SKILL_NAME}")
fi

# Generic ~/.agents/skills (Codex / cross-agent standard)
mkdir -p "$HOME/.agents/skills"
rm -rf "$HOME/.agents/skills/${SKILL_NAME}"
cp -R "$SRC" "$HOME/.agents/skills/${SKILL_NAME}"
chmod +x "$HOME/.agents/skills/${SKILL_NAME}/scripts/"*.mjs
INSTALLED+=("$HOME/.agents/skills/${SKILL_NAME}")

# Claude Code global skills
if [ -d "$HOME/.claude" ] || [ "${1:-}" = "--all" ]; then
  mkdir -p "$HOME/.claude/skills"
  rm -rf "$HOME/.claude/skills/${SKILL_NAME}"
  cp -R "$SRC" "$HOME/.claude/skills/${SKILL_NAME}"
  chmod +x "$HOME/.claude/skills/${SKILL_NAME}/scripts/"*.mjs
  INSTALLED+=("$HOME/.claude/skills/${SKILL_NAME}")
fi

echo "Installed ${SKILL_NAME} to:"
for p in "${INSTALLED[@]}"; do
  echo "  - $p"
done
echo "Done! Ask your agent to find, download, verify, or convert any book or paper."
