// Zero-dependency Node server: serves the dashboard and a small JSON API
// backed by public DexScreener endpoints (no API key required).
//
// Discovery: DexScreener "latest token profiles" filtered to Solana mints
// ending in "pump" (pump.fun launches), enriched in batches via the pairs
// endpoint. dexId "pumpfun" = still on bonding curve, "pumpswap" = migrated.
// Optional extra mints can be pinned via WATCH_MINTS (comma-separated).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePair, dedupeByMint, isPumpMint } from './lib/core.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 4173);
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS || 8000);
const DEX = 'https://api.dexscreener.com';
const pinned = (process.env.WATCH_MINTS || '').split(',').map((s) => s.trim()).filter(Boolean);

let cache = { at: 0, payload: null };

async function fetchJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'sw1002-pumpfun-dashboard/1.0' } });
  if (!res.ok) throw new Error(`upstream ${res.status} for ${url}`);
  return res.json();
}

async function discoverMints() {
  const profiles = await fetchJson(`${DEX}/token-profiles/latest/v1`);
  const mints = (Array.isArray(profiles) ? profiles : [])
    .filter((p) => p.chainId === 'solana' && isPumpMint(p.tokenAddress))
    .map((p) => p.tokenAddress);
  return [...new Set([...pinned, ...mints])].slice(0, 60);
}

async function fetchFeed() {
  if (cache.payload && Date.now() - cache.at < CACHE_TTL_MS) return cache.payload;
  const mints = await discoverMints();
  const tokens = [];
  // DexScreener accepts up to 30 comma-separated token addresses per call.
  for (let i = 0; i < mints.length; i += 30) {
    const batch = mints.slice(i, i + 30).join(',');
    const data = await fetchJson(`${DEX}/latest/dex/tokens/${batch}`);
    for (const pair of data.pairs || []) {
      const t = normalizePair(pair);
      if (t && (isPumpMint(t.mint) || pinned.includes(t.mint))) tokens.push(t);
    }
  }
  const deduped = dedupeByMint(tokens)
    .sort((a, b) => (b.pairCreatedAt || 0) - (a.pairCreatedAt || 0));
  const payload = {
    generatedAt: new Date().toISOString(),
    source: 'DexScreener public API (pumpfun/pumpswap pairs)',
    count: deduped.length,
    migrated: deduped.filter((t) => t.migrated).length,
    tokens: deduped,
  };
  cache = { at: Date.now(), payload };
  return payload;
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, service: 'sw1002-pumpfun-dashboard' }));
    }
    if (url.pathname === '/api/feed') {
      const payload = await fetchFeed();
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(payload));
    }
    if (url.pathname.startsWith('/api/token/')) {
      const mint = decodeURIComponent(url.pathname.slice('/api/token/'.length));
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
        res.writeHead(400, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'invalid mint address' }));
      }
      const data = await fetchJson(`${DEX}/latest/dex/tokens/${mint}`);
      const tokens = dedupeByMint((data.pairs || []).map(normalizePair));
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ mint, token: tokens[0] || null }));
    }
    if (url.pathname === '/core.mjs') {
      const body = await readFile(join(ROOT, 'lib/core.mjs'));
      res.writeHead(200, { 'content-type': 'text/javascript' });
      return res.end(body);
    }
    const rel = url.pathname === '/' ? 'public/index.html' : `public${normalize(url.pathname)}`;
    if (rel.includes('..')) throw new Error('bad path');
    const body = await readFile(join(ROOT, rel));
    res.writeHead(200, { 'content-type': MIME[extname(rel)] || 'application/octet-stream' });
    return res.end(body);
  } catch (err) {
    const status = err.code === 'ENOENT' ? 404 : 502;
    res.writeHead(status, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: String(err.message || err) }));
  }
});

if (process.argv.includes('--demo')) {
  // Dry-run / working demonstration without a browser: one live feed fetch.
  const payload = await fetchFeed();
  console.log(`feed ok: ${payload.count} pump.fun tokens (${payload.migrated} migrated to PumpSwap) at ${payload.generatedAt}`);
  for (const t of payload.tokens.slice(0, 5)) {
    console.log(`- ${t.symbol} mcap=$${Math.round(t.marketCapUsd || 0)} vol1h=$${Math.round(t.volume.h1)} bonding=${t.bondingProgressPct.toFixed(1)}% dex=${t.dexId} buys1h=${t.txns.h1.buys} sells1h=${t.txns.h1.sells}`);
  }
  process.exit(0);
}

server.listen(PORT, () => console.log(`pump.fun dashboard: http://localhost:${PORT}`));
