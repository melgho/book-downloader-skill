# Book Downloader Skill (`book-downloader`)

A standalone, zero-npm-dependency AI agent skill to resolve verified bibliographic metadata, locate direct open-access PDFs, audit downloaded PDF/EPUB integrity, convert EPUBs to searchable A4 PDFs, and organize books or academic papers cleanly.

Works with **Antigravity**, **Claude Code**, **Codex**, **Cursor**, and any agent supporting the `SKILL.md` standard.

## One-Liner Install

### Option A — Universal Agent Skill CLI (`npx skills`)
```bash
npx skills add melgho/book-downloader-skill
```

### Option B — Direct Shell One-Liner (Antigravity + Claude Code + `~/.agents/skills`)
```bash
curl -fsSL https://raw.githubusercontent.com/melgho/book-downloader-skill/main/install.sh | bash
```

## What's Included

- **`skills/book-downloader/SKILL.md`** — End-to-end acquisition runbook with strict anti-bot/CAPTCHA handoff discipline and content verification checklist.
- **`scripts/resolve_book.mjs`** — Resolves titles, authors, DOIs, and ISBNs across OpenAlex, Crossref, Open Library, arXiv, and HAL; expands common academic abbreviations; checks local folders for existing copies/MD5s; outputs structured JSON with verified direct links.
- **`scripts/fetch_and_verify.mjs`** — Downloads direct PDF/EPUB links, rejects HTML error pages, catches truncated EOF downloads, audits `~/Downloads` in batch (`--audit-downloads`), extracts page-1 previews via `pypdf` to catch wrong-DOI mismatches, and cleanly renames/moves validated files.
- **`scripts/epub_to_pdf.mjs`** — Zero-`node_modules` EPUB → searchable A4 PDF converter using Python stdlib (`zipfile` + `xml.etree`) and local Chrome/Chromium (`--headless=new --print-to-pdf`).

## Requirements

- **Node.js 18+** (uses built-in `fetch`; zero `npm install` needed)
- **Python 3** (`pypdf` recommended for deep page-1 text verification: `pip install pypdf`)
- **Google Chrome / Chromium / Brave / Edge** (only needed for EPUB → PDF conversion)

## Quick CLI Examples

```bash
# Resolve a paper by DOI or book by ISBN / title
node skills/book-downloader/scripts/resolve_book.mjs --doi "10.1016/j.ijpe.2016.05.009"
node skills/book-downloader/scripts/resolve_book.mjs --isbn "9780262121743"
node skills/book-downloader/scripts/resolve_book.mjs "Hair 2022 PLS-SEM"

# Audit all recent PDFs/EPUBs in ~/Downloads
node skills/book-downloader/scripts/fetch_and_verify.mjs --audit-downloads --days 3

# Convert an EPUB to a searchable A4 PDF
node skills/book-downloader/scripts/epub_to_pdf.mjs book.epub book.pdf
```

## License

MIT
