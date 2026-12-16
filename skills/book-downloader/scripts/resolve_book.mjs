#!/usr/bin/env node
/**
 * book-downloader — Standalone Book & Academic Paper Resolver
 *
 * Resolves verified bibliographic metadata, direct open-access PDFs, and
 * 1-click acquisition links (OpenAlex, Crossref, Open Library, arXiv, HAL,
 * Anna's Archive, Sci-Hub, Google Scholar) with zero external npm dependencies.
 *
 * Usage:
 *   node resolve_book.mjs "<title / author / query>"
 *   node resolve_book.mjs --doi "10.2307/1817064"
 *   node resolve_book.mjs --isbn "9780262121743"
 *   node resolve_book.mjs "<query>" --scan-dir "~/Documents/Library"
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const HOME = os.homedir();
const DEFAULT_ANNAS = (process.env.BOOK_ANNAS_MIRROR || "https://annas-archive.gd").replace(/\/+$/, "");
const DEFAULT_SCIHUB = (process.env.BOOK_SCIHUB_MIRROR || "https://sci-hub.fr").replace(/\/+$/, "");
const UA = "BookDownloaderSkill/1.0 (mailto:research@example.org)";

const ABBREVIATIONS = {
  "PLS-SEM": "Partial Least Squares Structural Equation Modeling",
  SEM: "Structural Equation Modeling",
  SCM: "Supply Chain Management",
  SCRM: "Supply Chain Risk Management",
  SRM: "Supplier Relationship Management",
  PSM: "Purchasing and Supply Management",
  TCO: "Total Cost of Ownership",
  AI: "Artificial Intelligence",
  ML: "Machine Learning",
  LLM: "Large Language Model",
  NLP: "Natural Language Processing",
  IS: "Information Systems",
  ERP: "Enterprise Resource Planning",
  IA: "Intelligence Artificielle",
};

function parseArgs(argv) {
  const opts = {
    query: "",
    doi: "",
    isbn: "",
    scanDirs: [path.join(HOME, "Downloads")],
    annasMirror: DEFAULT_ANNAS,
    scihubMirror: DEFAULT_SCIHUB,
  };
  const positional = [];
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--doi" && argv[i + 1]) opts.doi = argv[++i].trim();
    else if (a === "--isbn" && argv[i + 1]) opts.isbn = argv[++i].replace(/[^0-9Xx]/g, "");
    else if (a === "--scan-dir" && argv[i + 1]) opts.scanDirs.push(argv[++i].replace(/^~/, HOME));
    else if (a === "--annas-mirror" && argv[i + 1]) opts.annasMirror = argv[++i].replace(/\/+$/, "");
    else if (a === "--scihub-mirror" && argv[i + 1]) opts.scihubMirror = argv[++i].replace(/\/+$/, "");
    else positional.push(a);
  }
  opts.query = positional.join(" ").trim();
  if (!opts.doi && /^10\.\d{4,9}\/\S+$/i.test(opts.query)) {
    opts.doi = opts.query;
  }
  if (!opts.isbn && /^(97[89])?\d{9}[\dXx]$/.test(opts.query.replace(/[-\s]/g, ""))) {
    opts.isbn = opts.query.replace(/[-\s]/g, "");
  }
  return opts;
}

function expandAbbreviations(q) {
  let out = q;
  for (const [abbr, full] of Object.entries(ABBREVIATIONS)) {
    const re = new RegExp(`\\b${abbr.replace("-", "\\-")}\\b`, "g");
    if (re.test(out) && !out.toLowerCase().includes(full.toLowerCase())) {
      out = out.replace(re, full);
    }
  }
  return out;
}

function slugify(str, maxLen = 64) {
  return (str || "Document")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, maxLen) || "Document";
}

async function fetchJson(url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function cleanDoi(raw) {
  if (!raw) return "";
  return raw.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").trim();
}

function deriveArxivPdf(doi, landingUrl) {
  const d = (doi || "").toLowerCase();
  const m1 = d.match(/10\.48550\/arxiv\.([0-9]+\.[0-9]+(?:v\d+)?)/i);
  if (m1) return `https://arxiv.org/pdf/${m1[1]}.pdf`;
  const m2 = (landingUrl || "").match(/arxiv\.org\/(?:abs|pdf)\/([0-9]+\.[0-9]+(?:v\d+)?)/i);
  if (m2) return `https://arxiv.org/pdf/${m2[1]}.pdf`;
  return "";
}

async function queryOpenAlex({ query, doi }) {
  if (doi) {
    const clean = cleanDoi(doi);
    const data = await fetchJson(`https://api.openalex.org/works/https://doi.org/${clean}`);
    if (data && data.title) return [formatOpenAlex(data)];
    const cr = await fetchJson(`https://api.crossref.org/works/${encodeURIComponent(clean)}`);
    const m = cr?.message;
    if (m && m.title?.[0]) {
      return [{
        source: "crossref",
        title: m.title[0],
        authors: (m.author || []).slice(0, 5).map((a) => [a.given, a.family].filter(Boolean).join(" ")),
        year: m.published?.["date-parts"]?.[0]?.[0] || m.issued?.["date-parts"]?.[0]?.[0] || null,
        venue: m["container-title"]?.[0] || m.publisher || "",
        doi: clean,
        isbn: "",
        openAccessPdf: deriveArxivPdf(clean, m.URL || ""),
        arxivPdf: deriveArxivPdf(clean, m.URL || ""),
        citedBy: m["is-referenced-by-count"] || 0,
      }];
    }
    return [];
  }
  if (!query) return [];
  const url = `https://api.openalex.org/works?per-page=4&search=${encodeURIComponent(query)}`;
  const data = await fetchJson(url);
  return (data?.results || []).map(formatOpenAlex);
}

function formatOpenAlex(it) {
  const doi = cleanDoi(it.doi);
  const authors = (it.authorships || []).slice(0, 5).map((a) => a.author?.display_name).filter(Boolean);
  const bestOaPdf =
    it.best_oa_location?.pdf_url ||
    it.open_access?.oa_url ||
    (it.locations || []).map((l) => l.pdf_url).find(Boolean) ||
    "";
  const landing = it.best_oa_location?.landing_page_url || it.primary_location?.landing_page_url || "";
  const arxivPdf = deriveArxivPdf(doi, landing || bestOaPdf);
  return {
    source: "openalex",
    title: it.title || "",
    authors,
    year: it.publication_year || null,
    venue: it.primary_location?.source?.display_name || "",
    doi,
    isbn: "",
    openAccessPdf: arxivPdf || (bestOaPdf && /\.pdf(\?|$)/i.test(bestOaPdf) ? bestOaPdf : bestOaPdf),
    arxivPdf,
    citedBy: it.cited_by_count || 0,
  };
}

async function queryOpenLibrary({ query, isbn }) {
  const param = isbn ? `isbn=${encodeURIComponent(isbn)}` : `q=${encodeURIComponent(query)}`;
  if (!query && !isbn) return [];
  const data = await fetchJson(`https://openlibrary.org/search.json?limit=4&${param}`);
  return (data?.docs || []).map((d) => ({
    source: "openlibrary",
    title: d.title || "",
    authors: (d.author_name || []).slice(0, 5),
    year: d.first_publish_year || null,
    venue: (d.publisher || [])[0] || "",
    doi: "",
    isbn: (d.isbn || []).find((x) => x.length === 13) || (d.isbn || [])[0] || isbn || "",
    openAccessPdf: "",
    arxivPdf: "",
    openLibraryUrl: d.key ? `https://openlibrary.org${d.key}` : "",
  }));
}

async function queryHal({ query }) {
  if (!query) return [];
  const url = `https://api.archives-ouvertes.fr/search/?wt=json&rows=3&fl=title_s,authFullName_s,producedDateY_i,doiId_s,fileMain_s,uri_s&q=${encodeURIComponent(query)}`;
  const data = await fetchJson(url);
  return (data?.response?.docs || [])
    .filter((d) => d.fileMain_s)
    .map((d) => ({
      source: "hal",
      title: Array.isArray(d.title_s) ? d.title_s[0] : d.title_s || "",
      authors: (d.authFullName_s || []).slice(0, 5),
      year: d.producedDateY_i || null,
      venue: "HAL Open Archive",
      doi: cleanDoi(d.doiId_s),
      isbn: "",
      openAccessPdf: d.fileMain_s || "",
      arxivPdf: "",
    }));
}

function scanLocalDirs(dirs, queryTokens) {
  const matches = [];
  const md5s = new Set();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isFile() || !/\.(pdf|epub|djvu)$/i.test(e.name) || e.name.startsWith(".")) continue;
      const lower = e.name.toLowerCase();
      const hitCount = queryTokens.filter((t) => lower.includes(t)).length;
      if (hitCount >= Math.min(2, queryTokens.length) && queryTokens.length > 0) {
        const full = path.join(dir, e.name);
        const st = fs.statSync(full);
        const md5Match = e.name.match(/\b([a-f0-9]{32})\b/i);
        if (md5Match) md5s.add(md5Match[1].toLowerCase());
        matches.push({
          path: full,
          sizeMB: Number((st.size / 1048576).toFixed(2)),
          md5: md5Match ? md5Match[1].toLowerCase() : null,
          score: hitCount,
        });
      }
    }
  }
  matches.sort((a, b) => b.score - a.score);
  return { matches: matches.slice(0, 5), md5: [...md5s][0] || "" };
}

function buildSuggestedFilename(best, fallbackQuery) {
  const firstAuthor = best?.authors?.[0]
    ? best.authors[0].trim().split(/\s+/).slice(-1)[0]
    : "Unknown";
  const year = best?.year || "YYYY";
  const title = slugify(best?.title || fallbackQuery, 55);
  return `${slugify(firstAuthor, 24)}_${year}_${title}.pdf`;
}

async function main() {
  const opts = parseArgs(process.argv);
  if (!opts.query && !opts.doi && !opts.isbn) {
    console.error('Usage: node resolve_book.mjs "<query>" [--doi <doi>] [--isbn <isbn>] [--scan-dir <dir>]');
    process.exit(1);
  }

  const expandedQuery = expandAbbreviations(opts.query || opts.doi || opts.isbn);
  const tokens = expandedQuery
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);

  const [oaResults, olResults, halResults] = await Promise.all([
    queryOpenAlex({ query: expandedQuery, doi: opts.doi }),
    queryOpenLibrary({ query: expandedQuery, isbn: opts.isbn }),
    queryHal({ query: expandedQuery }),
  ]);

  const candidates = [];
  if (opts.isbn && olResults.length) candidates.push(...olResults, ...oaResults, ...halResults);
  else candidates.push(...oaResults, ...halResults, ...olResults);

  const best = candidates[0] || null;
  const verifiedDoi = opts.doi || best?.doi || "";
  const verifiedIsbn = opts.isbn || best?.isbn || "";
  const searchTerm = best?.title ? `${best.title} ${best.authors?.[0] || ""}`.trim() : expandedQuery;

  const { matches: localMatches, md5 } = scanLocalDirs(opts.scanDirs, tokens);
  const oaPdf =
    candidates.find((c) => c.arxivPdf)?.arxivPdf ||
    candidates.find((c) => c.openAccessPdf && /\.pdf(\?|$)/i.test(c.openAccessPdf))?.openAccessPdf ||
    best?.openAccessPdf ||
    "";

  const links = {
    openAccessPdf: oaPdf || null,
    doi: verifiedDoi ? `https://doi.org/${verifiedDoi}` : null,
    scihub: verifiedDoi ? `${opts.scihubMirror}/${verifiedDoi}` : null,
    annasMd5: md5 ? `${opts.annasMirror}/md5/${md5}` : null,
    annasDoiSearch: verifiedDoi ? `${opts.annasMirror}/search?q=${encodeURIComponent(verifiedDoi)}` : null,
    annasSearch: `${opts.annasMirror}/search?q=${encodeURIComponent(verifiedIsbn || searchTerm)}`,
    googleScholar: `https://scholar.google.com/scholar?q=${encodeURIComponent(searchTerm)}`,
    openLibrary: olResults[0]?.openLibraryUrl || `https://openlibrary.org/search?q=${encodeURIComponent(verifiedIsbn || searchTerm)}`,
    hal: `https://hal.science/search/index?q=${encodeURIComponent(searchTerm)}`,
    thesesFr: `https://theses.fr/resultats?q=${encodeURIComponent(searchTerm)}`,
  };

  console.log(
    JSON.stringify(
      {
        query: opts.query || opts.doi || opts.isbn,
        expandedQuery,
        suggestedFilename: buildSuggestedFilename(best, opts.query || opts.doi || opts.isbn),
        bestMatch: best,
        alternates: candidates.slice(1, 5),
        localMatches,
        links,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
});
