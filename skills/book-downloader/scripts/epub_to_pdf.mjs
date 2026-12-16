#!/usr/bin/env node
/**
 * book-downloader — Zero-Dependency EPUB to Searchable A4 PDF Converter
 *
 * Uses Python stdlib (zipfile + xml.etree) to assemble the EPUB spine into a
 * print-styled HTML document and renders it with local Chrome/Chromium headless
 * (`--print-to-pdf`). Zero npm packages required.
 *
 * Usage:
 *   node epub_to_pdf.mjs <input.epub> <output.pdf>
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

const [inEpubArg, outPdfArg] = process.argv.slice(2);
if (!inEpubArg || !outPdfArg) {
  console.error("Usage: node epub_to_pdf.mjs <input.epub> <output.pdf>");
  process.exit(1);
}

const inEpub = path.resolve(inEpubArg.replace(/^~/, os.homedir()));
const outPdf = path.resolve(outPdfArg.replace(/^~/, os.homedir()));
if (!fs.existsSync(inEpub)) {
  console.error(JSON.stringify({ ok: false, error: `Input EPUB not found: ${inEpub}` }));
  process.exit(1);
}

const chromeCandidates = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

const chromeBin = chromeCandidates.find((p) => fs.existsSync(p));
if (!chromeBin) {
  console.error(JSON.stringify({ ok: false, error: "No Chrome/Chromium binary found. Set CHROME_PATH env var." }));
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "book_epub2pdf_"));
fs.mkdirSync(path.dirname(outPdf), { recursive: true });

const pyBuildHtml = `
import zipfile, xml.etree.ElementTree as ET, os, re, sys, urllib.parse

epub_path, out_dir = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(epub_path, "r") as z:
    z.extractall(out_dir)

container = ET.parse(os.path.join(out_dir, "META-INF", "container.xml"))
opf_rel = container.find(".//{*}rootfile").attrib["full-path"]
opf_path = os.path.join(out_dir, opf_rel)
opf_dir = os.path.dirname(opf_path)
opf = ET.parse(opf_path)

manifest = {}
for item in opf.findall(".//{*}manifest/{*}item"):
    manifest[item.attrib["id"]] = urllib.parse.unquote(item.attrib["href"])

spine_files = []
for ref in opf.findall(".//{*}spine/{*}itemref"):
    idref = ref.attrib["idref"]
    if idref in manifest:
        p = os.path.normpath(os.path.join(opf_dir, manifest[idref]))
        if os.path.exists(p) and p.lower().endswith((".xhtml", ".html", ".htm")):
            spine_files.append(p)

def rewrite_src(match, chap_dir):
    attr, quote, val = match.group(1), match.group(2), match.group(3)
    if val.startswith(("http://", "https://", "data:", "file://", "#")):
        return match.group(0)
    abs_p = os.path.normpath(os.path.join(chap_dir, urllib.parse.unquote(val.split("#")[0])))
    if os.path.exists(abs_p):
        rel = os.path.relpath(abs_p, out_dir).replace(os.sep, "/")
        return f"{attr}={quote}{rel}{quote}"
    return match.group(0)

parts = []
for sf in spine_files:
    try:
        raw = open(sf, "r", encoding="utf-8", errors="ignore").read()
    except Exception:
        continue
    m = re.search(r"<body[^>]*>(.*?)</body>", raw, re.S | re.I)
    body = m.group(1) if m else raw
    body = re.sub(r"<script[^>]*>.*?</script>", "", body, flags=re.S | re.I)
    chap_dir = os.path.dirname(sf)
    body = re.sub(r'''(src|xlink:href)=(["'])([^"']+)\\2''', lambda mm: rewrite_src(mm, chap_dir), body, flags=re.I)
    parts.append('<section class="epub-chapter">' + body + "</section>")

combined = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 18mm 16mm; }
  body { font-family: Georgia, "Times New Roman", serif; font-size: 11pt; line-height: 1.48; color: #111; max-width: 100%; }
  h1, h2, h3 { page-break-after: avoid; color: #0B2545; }
  .epub-chapter { page-break-before: auto; margin-bottom: 18px; }
  img, svg { max-width: 100%; height: auto; }
  table { border-collapse: collapse; width: 100%; font-size: 9.5pt; }
  td, th { border: 1px solid #ccc; padding: 4px 6px; }
</style></head><body>""" + "\\n".join(parts) + "</body></html>"

out_html = os.path.join(out_dir, "_combined.html")
with open(out_html, "w", encoding="utf-8") as f:
    f.write(combined)
print(out_html)
`;

try {
  const combinedHtml = execFileSync("python3", ["-c", pyBuildHtml, inEpub, tmpDir], { encoding: "utf8" }).trim();
  execFileSync(
    chromeBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--no-pdf-header-footer",
      `--print-to-pdf=${outPdf}`,
      `file://${combinedHtml}`,
    ],
    { stdio: "pipe", timeout: 120000 }
  );
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

if (!fs.existsSync(outPdf) || fs.statSync(outPdf).size < 1024) {
  console.error(JSON.stringify({ ok: false, error: "PDF output was not created or is empty." }));
  process.exit(1);
}

const sizeMB = Number((fs.statSync(outPdf).size / 1048576).toFixed(2));
let pages = null;
try {
  pages = Number(
    execFileSync("python3", ["-c", "from pypdf import PdfReader; import sys; print(len(PdfReader(sys.argv[1]).pages))", outPdf], {
      encoding: "utf8",
    }).trim()
  );
} catch {
  // pypdf optional
}

console.log(JSON.stringify({ ok: true, input: inEpub, output: outPdf, pages, sizeMB }, null, 2));
