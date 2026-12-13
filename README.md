# pump.fun Monitoring Dashboard (SATWORK SW-1002)

Lightweight, real-time monitoring dashboard for pump.fun token launches,
bonding curves, buy/sell flow, migrations, and PumpSwap liquidity.
**Zero dependencies** — Node.js ≥ 18 standard library only, no API keys.

## Features (mapped to the bounty spec)

- **Real-time feed of newly launched tokens** — discovered from DexScreener's
  latest token profiles filtered to Solana mints ending in `pump`, enriched
  with live pair data; optional browser-direct **PumpPortal WebSocket**
  (`subscribeNewToken` + `subscribeMigration`) for push events, with polling
  as the always-on fallback.
- **Live market cap & trading volume** — mcap, price, 5m/1h volume, 1h price
  change per token, refreshed on a configurable interval (default 10 s).
- **Bonding curve progress** — estimated from market cap vs the ~$69k
  graduation threshold, shown as a progress bar (labelled as an estimate;
  exact curve state needs the on-chain curve account).
- **Buy/sell transaction feed** — per-token 1h buys/sells plus a flow panel
  built from snapshot deltas between polls.
- **Token migration detection** — a token whose main pair moves from
  `dexId: pumpfun` (bonding curve) to `dexId: pumpswap` is flagged
  "migrated", with an alert.
- **PumpSwap liquidity monitoring** — liquidity (USD) per migrated token and
  a ranked liquidity panel.
- **Configurable filters & watchlists** — search, min market cap, min 1h
  volume, min bonding %, migrated-only, watchlist-only; star tokens into a
  `localStorage` watchlist. Extra mints can be pinned server-side via
  `WATCH_MINTS`.
- **Configurable alerts** — market-cap threshold crosses, unusual 5m volume
  spikes (multiplier + absolute floor), migrations, new feed entries.
- **Responsive interface** — CSS grid that collapses to one column on mobile;
  all token metadata is HTML-escaped before rendering.

## Run it

```bash
cp .env.example .env   # optional; defaults work out of the box
npm start              # http://localhost:4173
```

Working demonstration without a browser (one live feed fetch, printed):

```bash
npm run demo
```

Tests (pure logic, no network):

```bash
npm test
```

Docker:

```bash
docker build -t pumpfun-dashboard . && docker run -p 4173:4173 pumpfun-dashboard
```

## Configuration

| Variable       | Default | Meaning                                             |
| -------------- | ------- | --------------------------------------------------- |
| `PORT`         | `4173`  | HTTP port                                           |
| `CACHE_TTL_MS` | `8000`  | Server-side feed cache (protects upstream limits)   |
| `WATCH_MINTS`  | —       | Comma-separated mints always included in the feed   |

## API

- `GET /api/health` → `{ ok: true }`
- `GET /api/feed` → `{ generatedAt, count, migrated, tokens[] }` — normalized
  tokens (mint, symbol, mcap, volume, txns, bonding %, migrated, liquidity).
- `GET /api/token/:mint` → single normalized token (address validated).

## Architecture

```
server.mjs      zero-dep HTTP server + DexScreener aggregation/cache
lib/core.mjs    pure logic: normalize, bonding %, migration, filters, alerts
public/         responsive dashboard (vanilla JS, imports lib/core.mjs)
tests/          node --test unit tests for the core logic
```

## Honest limitations

- Discovery depends on DexScreener's latest-profiles feed, so a brand-new
  launch can take a short while to appear; the PumpPortal WS toggle covers
  push latency when it can connect from the viewer's browser.
- Bonding % is a market-cap estimate, not the exact on-chain curve fill.
- Buy/sell flow is derived from aggregated 1h counters between polls, not
  individual trade prints. Swap in a trade-level stream (PumpPortal
  `subscribeTokenTrade`) if per-trade granularity is required.

Not financial advice. Data: DexScreener public API.
