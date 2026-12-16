---
name: book-downloader
description: >-
  General-purpose standalone skill to locate, fetch, verify, convert (EPUB to
  PDF), and organize any book, textbook, manual, standard, or academic paper by
  title, author, DOI, or ISBN. Use whenever the user asks to find, download,
  verify, convert, or clean up downloaded books or papers outside a specific
  PhD thesis dashboard workflow (for PhD Tower Control #NNN / corpus codes, use
  thesis-source-grabber instead).
---

# Book & Paper Downloader

Standalone, zero-npm-dependency workflow to resolve verified metadata, fetch clean PDF/EPUB copies, audit file integrity (catching HTML error pages, truncated downloads, and wrong-DOI mismatches), convert EPUBs to searchable A4 PDFs, and organize outputs.

All helper scripts live in `./scripts/` and require only Node 18+ and Python 3 (with `pypdf` for deep page-1 text verification and local Chrome/Chromium for EPUB-to-PDF conversion).

## Step 1: Resolve Verified Metadata & Direct Links

Run [resolve_book.mjs](./scripts/resolve_book.mjs) with a title, author, DOI, or ISBN:

```bash
node "./scripts/resolve_book.mjs" "<title / author / query>"
# Or target an exact identifier:
node "./scripts/resolve_book.mjs" --doi "10.2307/1817064"
node "./scripts/resolve_book.mjs" --isbn "9780262121743"
```

- Pass `--scan-dir "<path>"` to also check a local library folder for existing copies or embedded 32-character Anna's Archive MD5 hashes.
- Override mirrors via `BOOK_ANNAS_MIRROR` (default `https://annas-archive.gd`) or `BOOK_SCIHUB_MIRROR` (default `https://sci-hub.fr`).
- Always confirm `bestMatch.title` and `bestMatch.authors` match the user's request before trusting a DOI. If ambiguous, inspect `alternates` or ask the user to confirm.

## Step 2: Acquire via Cleanest Source First

Follow this waterfall in order:

1. **Local match**: If `localMatches` already has the exact book/paper, verify it with Step 3 instead of re-downloading.
2. **Direct open-access PDF**: If `links.openAccessPdf` (OpenAlex OA, arXiv, HAL, or institutional repository) is present, download and validate it in one command with [fetch_and_verify.mjs](./scripts/fetch_and_verify.mjs):
   ```bash
   node "./scripts/fetch_and_verify.mjs" \
     --url "<links.openAccessPdf>" \
     --out-dir "<target-dir>" \
     --name "<suggestedFilename>"
   ```
   Invalid/HTML responses are rejected and deleted automatically.
3. **`biblio` MCP (optional)**: If the `biblio` MCP server is available, try `biblio:get_paper` (for DOIs) or `biblio:search_books` / `biblio:get_download_links` / `biblio:download_book` (for books). Fall through if mirrors return 403 or empty results.
4. **Built-in `browser` subagent (interactive fallback)**:
   - Delegate to the `browser` subagent (`Model: "flash"`) with the best URL (`links.annasMd5`, `links.openAccessPdf`, `links.scihub`, `links.annasSearch`, or `links.googleScholar`).
   - Prefer clean IPFS (`ipfs.filebase.io`) or direct publisher/repository PDF links.
   - **Strict anti-bot / CAPTCHA rule**: STOP immediately and hand off to the user whenever a CAPTCHA, "verify you are human" check, Cloudflare Turnstile, DDoS-Guard challenge, waitlist countdown, login wall, or payment gate appears. Never solve, click through, wait out, or bypass anti-bot challenges, and never hop mirrors to evade a bot check.
   - When gated, present a concise Markdown table with 1-click links (`DOI`, `Anna's MD5`/`Search`, `Sci-Hub`, `Scholar`) so the user can download manually and hand the batch back for Step 3.

## Step 3: Audit, Convert EPUB → PDF, and File

Never move or report a downloaded file without verifying BOTH binary integrity and page-1 content:

- **Audit a single file** (checks `%PDF-`/`PK` header, EOF truncation, page count, and page-1/2 text):
  ```bash
  node "./scripts/fetch_and_verify.mjs" \
    --verify "<path-to-file>"
  ```
- **Batch-audit recent user downloads** (great when the user says *"check/treat my downloads"*):
  ```bash
  node "./scripts/fetch_and_verify.mjs" \
    --audit-downloads --days 3
  ```
  Inspect every `page1Preview` to catch **wrong-DOI papers** and **truncated (`corrupt_or_truncated`) downloads** before filing. Leave corrupted, mismatched, or unrelated personal files untouched and flag them clearly.
- **Convert EPUB to searchable A4 PDF** (when the user wants PDF or only an EPUB was available):
  ```bash
  node "./scripts/epub_to_pdf.mjs" \
    "<input.epub>" "<output.pdf>"
  ```
- **Validate, rename, and file cleanly**:
  ```bash
  node "./scripts/fetch_and_verify.mjs" \
    --file "<source-path>" \
    --out-dir "<target-dir>" \
    --name "<Author_YYYY_Short_Title.pdf>" \
    --move
  ```

## Validation Checklist

Before completing the request:
1. Confirm `ok: true` from `fetch_and_verify.mjs` (valid header, intact EOF, non-empty page count).
2. Confirm `page1Preview` (or EPUB title) actually matches the requested book/paper's author and title.
3. Report every saved file as a clickable `file://` link with page count and size in MB, and explicitly flag any truncated or mismatched files left in `~/Downloads`.
