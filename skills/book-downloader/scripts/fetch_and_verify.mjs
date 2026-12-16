#!/usr/bin/env node
/**
 * book-downloader — Standalone Downloader, PDF/EPUB Integrity Auditor & Filer
 *
 * Capabilities (zero npm dependencies; uses Node fetch + Python pypdf if installed):
 *   1. Download a direct PDF/EPUB URL and validate header, EOF integrity & page-1 text:
 *        node fetch_and_verify.mjs --url "<url>" [--out-dir "<dir>"] [--name "<file.pdf>"]
 *   2. Verify a single local PDF/EPUB file (catches HTML pages & truncated downloads):
 *        node fetch_and_verify.mjs --verify "<path>"
 *   3. Audit all recent PDF/EPUB files in ~/Downloads (or --dir):
 *        node fetch_and_verify.mjs --audit-downloads [--days 3] [--dir "<path>"]
 *   4. Validate, rename, and copy/move a local file cleanly into --out-dir:
 *        node fetch_and_verify.mjs --file "<path>" --out-dir "<dir>" [--name "<file.pdf>"] [--move]
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

const HOME = os.homedir();
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function parseArgs(argv) {
  const opts = {
    url: "",
    verify: "",
    file: "",
    auditDownloads: false,
    dir: path.join(HOME, "Downloads"),
    outDir: path.join(HOME, "Downloads"),
    name: "",
    days: 3,
    move: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--url" && argv[i + 1]) opts.url = argv[++i];
    else if (a === "--verify" && argv[i + 1]) opts.verify = argv[++i].replace(/^~/, HOME);
    else if (a === "--file" && argv[i + 1]) opts.file = argv[++i].replace(/^~/, HOME);
    else if (a === "--dir" && argv[i + 1]) opts.dir = argv[++i].replace(/^~/, HOME);
    else if (a === "--out-dir" && argv[i + 1]) opts.outDir = argv[++i].replace(/^~/, HOME);
    else if (a === "--name" && argv[i + 1]) opts.name = argv[++i];
    else if (a === "--days" && argv[i + 1]) opts.days = Number(argv[++i]) || 3;
    else if (a === "--audit-downloads") opts.auditDownloads = true;
    else if (a === "--move") opts.move = true;
  }
  return opts;
}

function inspectFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return { ok: false, path: filePath, status: "missing", error: "File does not exist" };
  }
  const st = fs.statSync(filePath);
  const sizeMB = Number((st.size / 1048576).toFixed(2));
  if (!st.isFile() || st.size < 1024) {
    return { ok: false, path: filePath, sizeMB, status: "too_small", error: `Only ${st.size} bytes` };
  }

  const fd = fs.openSync(filePath, "r");
  const head = Buffer.alloc(16);
  fs.readSync(fd, head, 0, 16, 0);
  fs.closeSync(fd);

  const ascii = head.toString("ascii");
  const isPdf = ascii.startsWith("%PDF-");
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  const ext = path.extname(filePath).toLowerCase();

  if (isZip || ext === ".epub") {
    if (!isZip) {
      return { ok: false, path: filePath, sizeMB, status: "invalid_epub", error: `Expected PK zip header, got "${ascii.slice(0, 8)}"` };
    }
    const pyCheck = `
import zipfile, xml.etree.ElementTree as ET, json, sys
p = sys.argv[1]
try:
    with zipfile.ZipFile(p, 'r') as z:
        bad = z.testzip()
        if bad:
            print(json.dumps({"ok": False, "status": "corrupt_zip", "error": f"Corrupt member: {bad}"}))
            sys.exit(0)
        title = ""
        if "META-INF/container.xml" in z.namelist():
            c = ET.fromstring(z.read("META-INF/container.xml"))
            opf_path = c.find(".//{*}rootfile").attrib["full-path"]
            opf = ET.fromstring(z.read(opf_path))
            t = opf.find(".//{*}title")
            if t is not None and t.text:
                title = t.text.strip()
        print(json.dumps({"ok": True, "format": "epub", "status": "valid", "title": title, "entries": len(z.namelist())}))
except Exception as e:
    print(json.dumps({"ok": False, "status": "corrupt_epub", "error": str(e)}))
`;
    const out = execFileSync("python3", ["-c", pyCheck, filePath], { encoding: "utf8" }).trim();
    return { path: filePath, sizeMB, ...JSON.parse(out) };
  }

  if (!isPdf) {
    return {
      ok: false,
      path: filePath,
      sizeMB,
      status: "invalid_header",
      error: `Not a PDF/EPUB (header: "${ascii.slice(0, 12).replace(/\s+/g, " ")}"). Likely an HTML error or anti-bot page.`,
    };
  }

  const pyPdf = `
import json, sys
p = sys.argv[1]
try:
    from pypdf import PdfReader
    r = PdfReader(p)
    n = len(r.pages)
    p1 = (r.pages[0].extract_text() or "").replace("\\n", " ").strip()[:320] if n > 0 else ""
    p2 = (r.pages[1].extract_text() or "").replace("\\n", " ").strip()[:200] if n > 1 else ""
    print(json.dumps({"ok": True, "format": "pdf", "status": "valid", "pages": n, "page1Preview": p1, "page2Preview": p2 if len(p1) < 40 else ""}))
except ImportError:
    raw = open(p, "rb").read()
    has_eof = b"%%EOF" in raw[-4096:]
    print(json.dumps({"ok": has_eof, "format": "pdf", "status": "valid" if has_eof else "truncated", "pages": None, "note": "pypdf not installed; checked header+EOF"}))
except Exception as e:
    print(json.dumps({"ok": False, "format": "pdf", "status": "corrupt_or_truncated", "error": str(e)}))
`;
  const out = execFileSync("python3", ["-c", pyPdf, filePath], { encoding: "utf8" }).trim();
  return { path: filePath, sizeMB, ...JSON.parse(out) };
}

async function downloadDirect(url, outDir, name) {
  fs.mkdirSync(outDir, { recursive: true });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  let res;
  try {
    res = await fetch(url, {
      redirect: "follow",
      headers: { "User-Agent": UA, Accept: "application/pdf,application/epub+zip,*/*" },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    return { ok: false, url, status: `http_${res.status}`, error: `HTTP ${res.status} ${res.statusText}` };
  }

  const buf = Buffer.from(await res.arrayBuffer());
  const head = buf.subarray(0, 16);
  const isPdf = head.toString("ascii").startsWith("%PDF-");
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  if (!isPdf && !isZip) {
    return {
      ok: false,
      url,
      status: "non_document_response",
      contentType: res.headers.get("content-type") || "",
      error: `Downloaded payload is not a PDF or EPUB (got "${head.toString("ascii").slice(0, 14).replace(/\s+/g, " ")}").`,
    };
  }

  const ext = isPdf ? ".pdf" : ".epub";
  let fileName = name || path.basename(new URL(res.url).pathname) || `download_${Date.now()}${ext}`;
  if (!path.extname(fileName)) fileName += ext;
  const destPath = path.join(outDir, fileName);
  fs.writeFileSync(destPath, buf);

  const report = inspectFile(destPath);
  if (!report.ok) {
    fs.unlinkSync(destPath);
    return { ...report, url, removedInvalidFile: true };
  }
  return { ...report, url, finalUrl: res.url };
}

function auditDownloads(dir, days) {
  if (!fs.existsSync(dir)) return { ok: false, error: `Directory not found: ${dir}` };
  const cutoffMs = Date.now() - days * 86400 * 1000;
  const files = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && /\.(pdf|epub)$/i.test(e.name) && !e.name.startsWith("."))
    .map((e) => {
      const full = path.join(dir, e.name);
      return { name: e.name, full, mtimeMs: fs.statSync(full).mtimeMs };
    })
    .filter((f) => f.mtimeMs >= cutoffMs)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const results = files.map((f) => ({ file: f.name, ...inspectFile(f.full) }));
  return {
    ok: true,
    dir,
    days,
    total: results.length,
    valid: results.filter((r) => r.ok).length,
    invalid: results.filter((r) => !r.ok).length,
    results,
  };
}

function fileDocument(src, outDir, name, move) {
  const report = inspectFile(src);
  if (!report.ok) {
    return { ...report, action: "rejected" };
  }
  fs.mkdirSync(outDir, { recursive: true });
  const ext = path.extname(src) || (report.format === "epub" ? ".epub" : ".pdf");
  let destName = name || path.basename(src);
  if (!path.extname(destName)) destName += ext;
  const destPath = path.join(outDir, destName);

  if (path.resolve(src) !== path.resolve(destPath)) {
    if (move) {
      try {
        fs.renameSync(src, destPath);
      } catch {
        fs.copyFileSync(src, destPath);
        fs.unlinkSync(src);
      }
    } else {
      fs.copyFileSync(src, destPath);
    }
  }
  return { ...report, action: move ? "moved" : "copied", source: src, destination: destPath };
}

async function main() {
  const opts = parseArgs(process.argv);
  let result;
  if (opts.url) result = await downloadDirect(opts.url, opts.outDir, opts.name);
  else if (opts.verify) result = inspectFile(opts.verify);
  else if (opts.auditDownloads) result = auditDownloads(opts.dir, opts.days);
  else if (opts.file) result = fileDocument(opts.file, opts.outDir, opts.name, opts.move);
  else {
    console.error("Usage: node fetch_and_verify.mjs (--url <url> | --verify <path> | --audit-downloads | --file <path>) [--out-dir <dir>] [--name <file>] [--move]");
    process.exit(1);
  }
  console.log(JSON.stringify(result, null, 2));
  if (result && result.ok === false) process.exit(2);
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
});
