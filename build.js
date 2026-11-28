#!/usr/bin/env node
'use strict';

/*
 * Hallmark Holiday Movies: a Stremio add-on.
 * Static build for GitHub Pages. Zero dependencies. Needs Node 18+ (built-in fetch).
 * Run `node build.js` and it writes the whole add-on as JSON files into ./site
 *
 * Catalogs
 *   hallmark-new      : 2026 holiday premieres (Christmas in July + Countdown to Christmas
 *                       + anything else TMDB tags as a 2026 Hallmark holiday movie)
 *   hallmark-archive  : Hallmark holiday movies from ARCHIVE_FROM to ARCHIVE_TO,
 *                       filterable by year
 *
 * Data
 *   Live from TMDB (free API key) using three signals combined:
 *     1. Hallmark production companies (Crown Media / Hallmark Media etc.)
 *     2. Movies streaming on Hallmark+ (TMDB watch providers, US)
 *     3. Christmas / Hanukkah keywords, holiday words in the title, or a Nov/Dec premiere
 *   Plus data/seed-2026.json so every announced 2026 title shows up even before
 *   TMDB catalogs it. Rebuilt every REFRESH_HOURS, cached to disk.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { Readable } = require('stream');

// Real IMDb ratings from IMDb's official daily data file. TMDB's own user score is a
// different number, so it is never shown as the IMDb rating.
async function applyImdbRatings(movies) {
  const want = new Map();
  for (const m of movies) { m.rating = null; if (/^tt\d+$/.test(m.id)) want.set(m.id, m); }
  try {
    const res = await fetch('https://datasets.imdbws.com/title.ratings.tsv.gz');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rl = readline.createInterface({ input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    let n = 0;
    for await (const line of rl) {
      const m = want.get(line.slice(0, line.indexOf('\t')));
      if (m) { m.rating = line.split('\t')[1]; n++; }
    }
    log(`imdb ratings: ${n} of ${want.size} movies rated`);
  } catch (e) {
    log('imdb ratings unavailable, leaving them blank:', e.message);
  }
}

// ---------- config ----------
const OUT_DIR = process.env.OUT_DIR || path.join(__dirname, 'site');
const TMDB_KEY = (process.env.TMDB_API_KEY || '').trim();
const TMDB_BASE = process.env.TMDB_BASE || 'https://api.themoviedb.org/3';
const CINEMETA_BASE = process.env.CINEMETA_BASE || 'https://v3-cinemeta.strem.io';
const REFRESH_HOURS = Number(process.env.REFRESH_HOURS || 12);
// The new row follows the current holiday season. It switches to the new year on June 1,
// right before Christmas in July, so the row is never empty in the early months of a year.
const NOW = new Date();
const SEASON = NOW.getUTCMonth() >= 5 ? NOW.getUTCFullYear() : NOW.getUTCFullYear() - 1;
const NEW_YEAR = Number(process.env.NEW_YEAR || SEASON);
const ARCHIVE_FROM = Number(process.env.ARCHIVE_FROM || 2012);
const ARCHIVE_TO = Number(process.env.ARCHIVE_TO || NEW_YEAR - 1);
const REGION = process.env.WATCH_REGION || 'US';
const CACHE_DIR = process.env.CACHE_DIR || path.join(__dirname, 'cache');
const CACHE_FILE = path.join(CACHE_DIR, 'index.json');
const SEED_FILE = path.join(__dirname, 'data', 'seed-2026.json');
const EXTRA_FILE = path.join(__dirname, 'data', 'extra-titles.json');
const IMG = 'https://image.tmdb.org/t/p/';

const HOLIDAY_WORDS = /christmas|xmas|holiday|santa|st\.? nick|no[eë]l|noelle|mistletoe|yule|jingle|sleigh|reindeer|hanukkah|chanukah|kwanzaa|merry|jolly|tinsel|ornament|gingerbread|eggnog|north pole|nutcracker|\bcarol|wreath|stocking|twelve days|12 days|nights before|deck the|candy cane|fruitcake|snow ?globe|snowflake|snowbound|\belf\b|elves|navidad|nochebuena|winter wonderland/i;
const NOT_HOLIDAY = /halloween|harvest|autumn|fall into|valentine|spring|summer(?! christmas)|easter|loveuary/i;

const ARCHIVE_YEARS = [];
for (let y = ARCHIVE_TO; y >= ARCHIVE_FROM; y--) ARCHIVE_YEARS.push(String(y));

const manifest = {
  id: 'community.hallmark.holiday',
  version: `1.1.${NEW_YEAR}`, // bumps each season so Stremio picks up the new row names
  name: 'Hallmark Holiday Movies',
  description: `Every Hallmark holiday movie in one place: the ${NEW_YEAR} premieres (Countdown to Christmas, Christmas in July, Hallmark+) plus the ${ARCHIVE_FROM}-${ARCHIVE_TO} back catalog. Refreshes itself twice a day.`,
  logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/7e/Christmas_tree_icon.svg/256px-Christmas_tree_icon.svg.png',
  resources: ['catalog', { name: 'meta', types: ['movie'], idPrefixes: ['hallmark-'] }],
  types: ['movie'],
  idPrefixes: ['hallmark-'],
  catalogs: [
    {
      type: 'movie',
      id: 'hallmark-new',
      name: `Hallmark Holiday ${NEW_YEAR}`,
      extra: [
        { name: 'genre', options: ['Countdown to Christmas', 'Christmas in July', 'Other Hallmark premieres'], isRequired: false }
      ]
    },
    {
      type: 'movie',
      id: 'hallmark-archive',
      name: `Hallmark Holiday ${ARCHIVE_FROM}-${ARCHIVE_TO}`,
      extra: [
        { name: 'genre', options: ARCHIVE_YEARS, isRequired: false }
      ]
    }
  ],
  behaviorHints: { configurable: false }
};

// ---------- small helpers ----------
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
const slug = (s) => norm(s).replace(/ /g, '-');
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx], idx); }
  });
  await Promise.all(workers);
  return out;
}

async function getJson(url, headers = {}, tries = 4) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept: 'application/json', ...headers } });
      if (res.status === 429) { await sleep(Number(res.headers.get('retry-after') || 2) * 1000); continue; }
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (attempt === tries) { log('fetch failed', url.replace(/api_key=[^&]+/, 'api_key=***'), e.message); return null; }
      await sleep(500 * attempt);
    }
  }
  return null;
}

// ---------- TMDB ----------
const tmdbBearer = TMDB_KEY.startsWith('eyJ');
function tmdb(pathname, params = {}) {
  const u = new URL(TMDB_BASE + pathname);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, v);
  if (!tmdbBearer) u.searchParams.set('api_key', TMDB_KEY);
  return getJson(u.toString(), tmdbBearer ? { authorization: `Bearer ${TMDB_KEY}` } : {});
}

async function findHallmarkCompanies() {
  const ids = new Set();
  for (const q of ['Hallmark', 'Crown Media']) {
    for (let page = 1; page <= 3; page++) {
      const r = await tmdb('/search/company', { query: q, page });
      if (!r || !r.results) break;
      for (const c of r.results) {
        // "Hallmark Entertainment" made 90s/00s miniseries, not the channel's holiday movies
        if (/hallmark|crown media/i.test(c.name) && !/hallmark entertainment|hallmark hall of fame/i.test(c.name)) ids.add(c.id);
      }
      if (page >= r.total_pages) break;
    }
  }
  return [...ids];
}

async function findHallmarkProviders() {
  const r = await tmdb('/watch/providers/movie', { watch_region: REGION });
  return (r && r.results ? r.results : []).filter((p) => /hallmark/i.test(p.provider_name)).map((p) => p.provider_id);
}

async function findHolidayKeywords() {
  const wanted = ['christmas', 'christmas movie', 'christmas romance', 'christmas eve', 'christmas in july',
    'christmas tree', 'christmas party', 'christmas spirit', 'christmas magic', 'santa claus', 'hanukkah', 'chanukah', 'holiday season'];
  const ids = new Set();
  for (const q of wanted) {
    const r = await tmdb('/search/keyword', { query: q });
    for (const k of (r && r.results) || []) if (norm(k.name) === norm(q)) ids.add(k.id);
  }
  return [...ids];
}

async function discoverAll(params) {
  const results = [];
  for (let page = 1; page <= 50; page++) {
    const r = await tmdb('/discover/movie', { ...params, page, include_adult: 'false', sort_by: 'primary_release_date.desc' });
    if (!r || !r.results) break;
    results.push(...r.results);
    if (page >= r.total_pages) break;
  }
  return results;
}

function looksHoliday(m) {
  const t = m.title || m.original_title || '';
  if (HOLIDAY_WORDS.test(t)) return true;
  const d = m.release_date || '';
  const month = Number(d.slice(5, 7));
  // Hallmark premieres in Nov/Dec are almost always Countdown to Christmas / Miracles of Christmas
  return (month === 11 || month === 12) && !NOT_HOLIDAY.test(t);
}

// ---------- Cinemeta (backup lookup for brand new titles) ----------
async function cinemetaSearch(title, year) {
  const r = await getJson(`${CINEMETA_BASE}/catalog/movie/top/search=${encodeURIComponent(title)}.json`);
  const metas = (r && r.metas) || [];
  const t = norm(title);
  return metas.find((m) => norm(m.name) === t && String(m.releaseInfo || m.year || '').startsWith(String(year)))
    || metas.find((m) => norm(m.name) === t) || null;
}

// ---------- index build ----------
let INDEX = readJson(CACHE_FILE, null);
const imdbCache = (INDEX && INDEX.imdbCache) || {};

async function imdbFor(tmdbId) {
  if (tmdbId in imdbCache) return imdbCache[tmdbId];
  const r = await tmdb(`/movie/${tmdbId}/external_ids`);
  const id = r && r.imdb_id && /^tt\d+$/.test(r.imdb_id) ? r.imdb_id : null;
  if (r) imdbCache[tmdbId] = id; // only cache real answers, retry failures next refresh
  return id;
}

function toEntry(m, extra = {}) {
  return {
    tmdb: m.id,
    title: m.title,
    released: m.release_date || null,
    overview: m.overview || '',
    poster: m.poster_path ? IMG + 'w500' + m.poster_path : null,
    background: m.backdrop_path ? IMG + 'w1280' + m.backdrop_path : null,
    rating: m.vote_average ? m.vote_average.toFixed(1) : null,
    ...extra
  };
}

async function resolveSeed(seed) {
  const names = [seed.title, ...(seed.alt || [])];
  const year = Number(seed.premiere.slice(0, 4));
  if (TMDB_KEY) {
    for (const name of names) {
      for (const params of [{ primary_release_year: year }, { year }, {}]) {
        const r = await tmdb('/search/movie', { query: name, ...params });
        const hits = (r && r.results) || [];
        const exact = hits.filter((h) => norm(h.title) === norm(name));
        const pick = exact.find((h) => (h.release_date || '').startsWith(String(year)))
          || exact.find((h) => !h.release_date || Number(h.release_date.slice(0, 4)) >= year - 1);
        if (pick) return toEntry(pick, { title: seed.title, premiere: seed.premiere, event: seed.event });
      }
    }
  }
  for (const name of names) {
    const c = await cinemetaSearch(name, year);
    if (c) {
      return {
        tmdb: null, imdb: c.imdb_id || c.id, title: seed.title, released: seed.premiere, premiere: seed.premiere,
        event: seed.event, overview: c.description || '', poster: c.poster || null, background: c.background || null, rating: c.imdbRating || null
      };
    }
  }
  // Not listed anywhere yet: still show it, with a placeholder entry we serve meta for ourselves
  return { tmdb: null, imdb: null, title: seed.title, released: seed.premiere, premiere: seed.premiere, event: seed.event, overview: '', poster: null, background: null, rating: null };
}

async function buildIndex() {
  const t0 = Date.now();
  log('building index...');
  const seeds = (readJson(SEED_FILE, { movies: [] }).movies || []).concat(readJson(EXTRA_FILE, { movies: [] }).movies || []);
  const byTmdb = new Map();

  if (TMDB_KEY) {
    const [companies, providers, keywords] = await Promise.all([findHallmarkCompanies(), findHallmarkProviders(), findHolidayKeywords()]);
    log(`tmdb: ${companies.length} Hallmark companies, ${providers.length} Hallmark providers, ${keywords.length} holiday keywords`);

    const sources = [];
    if (companies.length) sources.push({ with_companies: companies.join('|') });
    if (providers.length) sources.push({ with_watch_providers: providers.join('|'), watch_region: REGION });

    const years = [];
    for (let y = ARCHIVE_FROM; y <= Math.max(ARCHIVE_TO, NEW_YEAR); y++) years.push(y);

    const jobs = [];
    for (const src of sources) for (const y of years) {
      if (keywords.length) jobs.push({ params: { ...src, primary_release_year: y, with_keywords: keywords.join('|') }, trusted: true });
      jobs.push({ params: { ...src, primary_release_year: y }, trusted: false });
    }
    const batches = await mapLimit(jobs, 6, async (j) => ({ j, res: await discoverAll(j.params) }));
    for (const { j, res } of batches) {
      for (const m of res) {
        if (!j.trusted && !looksHoliday(m)) continue;
        if (!m.release_date) continue;
        if (!byTmdb.has(m.id)) byTmdb.set(m.id, toEntry(m));
      }
    }
    log(`tmdb discover: ${byTmdb.size} holiday candidates`);
  } else {
    log('TMDB_API_KEY not set: archive catalog will be empty, 2026 list resolved through Cinemeta only');
  }

  // seeds (2026 announced titles) override / add to discovered ones
  const seedEntries = await mapLimit(seeds, 6, resolveSeed);
  const seeded = [];
  for (const e of seedEntries) {
    if (e.tmdb && byTmdb.has(e.tmdb)) Object.assign(byTmdb.get(e.tmdb), { title: e.title, premiere: e.premiere, event: e.event });
    else seeded.push(e);
  }

  const all = [...byTmdb.values(), ...seeded];
  await mapLimit(all.filter((e) => e.tmdb && !e.imdb), 8, async (e) => { e.imdb = await imdbFor(e.tmdb); });

  // de-dupe by imdb id (same movie can appear twice under TMDB duplicates)
  const seen = new Set();
  const movies = [];
  for (const e of all) {
    const key = e.imdb || (e.tmdb ? 'tmdb' + e.tmdb : 'seed' + slug(e.title));
    if (seen.has(key)) continue;
    seen.add(key);
    e.id = e.imdb || (e.tmdb ? `hallmark-tmdb-${e.tmdb}` : `hallmark-seed-${slug(e.title)}`);
    e.year = Number((e.premiere || e.released || '0').slice(0, 4));
    movies.push(e);
  }

  INDEX = { builtAt: new Date().toISOString(), movies, imdbCache };
  try { fs.mkdirSync(CACHE_DIR, { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify(INDEX)); } catch (e) { log('cache write failed', e.message); }
  const n = movies.filter((m) => m.year === NEW_YEAR).length;
  const a = movies.filter((m) => m.year >= ARCHIVE_FROM && m.year <= ARCHIVE_TO).length;
  log(`index ready in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${n} in ${NEW_YEAR}, ${a} in ${ARCHIVE_FROM}-${ARCHIVE_TO}`);
  return INDEX;
}

// ---------- Stremio responses ----------
const TZ = process.env.TZ_PREMIERES || 'America/New_York';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const fmtDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function toMeta(m) {
  const date = m.premiere || m.released;
  const upcoming = date && date > today();
  const lines = [];
  if (m.event) lines.push(`${m.event} ${m.year}`);
  if (date) lines.push(upcoming ? `Premieres ${fmtDate(date)}` : `Premiered ${fmtDate(date)}`);
  const head = lines.join(' | ');
  return {
    id: m.id,
    type: 'movie',
    name: m.title,
    poster: m.poster || undefined,
    posterShape: 'poster',
    background: m.background || undefined,
    description: [head, m.overview].filter(Boolean).join('\n\n') || undefined,
    releaseInfo: String(m.year || ''),
    released: date ? new Date(date + 'T00:00:00Z').toISOString() : undefined,
    imdbRating: m.rating || undefined,
    genres: ['Holiday', 'Romance']
  };
}

function catalogItems(index, catId, extra) {
  let list;
  if (catId === 'hallmark-new') {
    list = index.movies.filter((m) => m.year === NEW_YEAR);
    if (extra.genre === 'Countdown to Christmas') list = list.filter((m) => m.event === 'Countdown to Christmas');
    else if (extra.genre === 'Christmas in July') list = list.filter((m) => m.event === 'Christmas in July');
    else if (extra.genre === 'Other Hallmark premieres') list = list.filter((m) => !m.event);
    // already premiered (newest first), then upcoming (soonest first)
    const t = today();
    const d = (m) => m.premiere || m.released || '';
    const aired = list.filter((m) => d(m) <= t).sort((a, b) => d(b).localeCompare(d(a)));
    const soon = list.filter((m) => d(m) > t).sort((a, b) => d(a).localeCompare(d(b)));
    list = [...aired, ...soon];
  } else if (catId === 'hallmark-archive') {
    list = index.movies.filter((m) => m.year >= ARCHIVE_FROM && m.year <= ARCHIVE_TO);
    if (extra.genre && /^\d{4}$/.test(extra.genre)) list = list.filter((m) => m.year === Number(extra.genre));
    list.sort((a, b) => (b.released || '').localeCompare(a.released || ''));
  } else return null;

  return list.map(toMeta);
}

function writeJson(rel, obj) {
  const f = path.join(OUT_DIR, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(obj));
}

async function main() {
  if (!TMDB_KEY) log('Tip: set TMDB_API_KEY for the full archive (free at themoviedb.org/settings/api)');
  const index = await buildIndex();
  await applyImdbRatings(index.movies);
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  writeJson('manifest.json', manifest);
  let files = 1;
  for (const cat of manifest.catalogs) {
    writeJson(`catalog/movie/${cat.id}.json`, { metas: catalogItems(index, cat.id, {}) });
    files++;
    for (const g of cat.extra.find((e) => e.name === 'genre').options) {
      // GitHub Pages decodes %20 in the request, so the file name keeps real spaces
      writeJson(`catalog/movie/${cat.id}/genre=${g}.json`, { metas: catalogItems(index, cat.id, { genre: g }) });
      files++;
    }
  }
  for (const m of index.movies.filter((x) => x.id.startsWith('hallmark-'))) {
    writeJson(`meta/movie/${m.id}.json`, { meta: toMeta(m) });
    files++;
  }
  fs.writeFileSync(path.join(OUT_DIR, '.nojekyll'), '');
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'),
    `<!doctype html><meta charset="utf-8"><title>${manifest.name}</title><body style="font-family:system-ui;max-width:40em;margin:3em auto;padding:0 1em">` +
    `<h1>${manifest.name}</h1><p>${manifest.description}</p><p>To install, copy this link and paste it into the search bar on Stremio's Add-ons page:</p>` +
    `<p><code id="u"></code></p><p><a id="s">Or tap here to open it in Stremio</a></p><p>Last updated ${new Date().toUTCString()}. ${index.movies.length} movies.</p>` +
    `<script>const u=location.href.replace(/[^/]*$/,'')+'manifest.json';document.getElementById('u').textContent=u;document.getElementById('s').href=u.replace(/^https?:/,'stremio:');</script>`);
  log(`wrote ${files} files to ${OUT_DIR}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
